/* ============================================================
   SÖRAPP – fő alkalmazáslogika
   Felépítés: segédfüggvények → alap UI → belépés → nézetek →
   adatok → listák → statisztika → visszatekintő → modalok →
   közösségi funkciók → beállítások → admin → indítás
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    // ============================================================
    // SEGÉDFÜGGVÉNYEK
    // ============================================================

    const $ = (id) => document.getElementById(id);

    const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);

    // Szöveg biztonságos átadása inline onclick="fn(...)" attribútumban (az aposztróf sem töri el)
    const toJsArg = (value) => escapeHtml(JSON.stringify(String(value ?? '')));

    // A táblázatból tizedesvesszős szám is érkezhet ("7,5")
    const toNumber = (value) => parseFloat(String(value ?? '').replace(',', '.')) || 0;
    const sumBy = (items, getValue) => items.reduce((sum, item) => sum + getValue(item), 0);
    const averageOf = (items) => (items.length ? sumBy(items, (item) => toNumber(item.avg)) / items.length : 0);
    const itemName = (item) => item.beerName || item.drinkName;
    const itemAbv = (item) => toNumber(item.beerPercentage || item.drinkPercentage);
    const formatDate = (date, fallback) => (date ? new Date(date).toLocaleDateString('hu-HU') : fallback);
    const capitalize = (word) => word[0].toUpperCase() + word.slice(1);
    const pad2 = (number) => String(number).padStart(2, '0');

    function countBy(items, getKey) {
        const counts = {};
        items.forEach((item) => {
            const key = getKey(item);
            counts[key] = (counts[key] || 0) + 1;
        });
        return counts;
    }

    // [kulcs, darab] párok csökkenő sorrendben
    const rankedCounts = (items, getKey) => Object.entries(countBy(items, getKey)).sort((a, b) => b[1] - a[1]);

    // Dátum biztonságos konvertálása ("2023-10-10 12:00:00" és "2023. 10. 10." is érkezhet)
    function parseBeerDate(value) {
        if (!value) return null;
        for (const candidate of [String(value).replace(' ', 'T'), value]) {
            const date = new Date(candidate);
            if (!isNaN(date.getTime())) return date;
        }
        return null;
    }

    // Az év hányadik hete (heti bontású grafikonokhoz)
    function weekOfYear(date) {
        const jan1 = new Date(date.getFullYear(), 0, 1);
        return Math.ceil(((date - jan1) / 86400000 + jan1.getDay() + 1) / 7);
    }

    // --- Bejelentkezett felhasználó (localStorage) ---
    function getUserData() {
        try {
            return JSON.parse(localStorage.getItem('userData'));
        } catch {
            return null;
        }
    }
    const setUserData = (data) => localStorage.setItem('userData', JSON.stringify(data));
    function patchUserData(changes) {
        const userData = getUserData();
        if (userData) setUserData({ ...userData, ...changes });
    }

    // --- Szerverhívás: minden kérés ezen az egy helyen megy át ---
    async function api(action, payload = {}, { auth = true } = {}) {
        const headers = { 'Content-Type': 'application/json' };
        if (auth) headers.Authorization = `Bearer ${localStorage.getItem('userToken')}`;

        const response = await fetch('/api/sheet', {
            method: 'POST',
            headers,
            body: JSON.stringify({ action, ...payload })
        });
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw Object.assign(new Error(body.error || ''), { status: response.status, details: body });
        }
        return response.json();
    }

    // Hiba kiírása; lejárt munkamenetnél kiléptet
    function handleApiError(error, fallbackMessage) {
        console.error(fallbackMessage, error);
        if (error.status === 401) {
            showError('A munkameneted lejárt, kérlek jelentkezz be újra.');
            setTimeout(switchToGuestView, 2000);
            return;
        }
        showError(error.message || fallbackMessage);
    }

    // --- Értesítések ---
    const TOAST_COLORS = { success: '#27ae60', error: '#e74c3c', info: '#667eea' };

    function showNotification(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = 'theme-toast';
        toast.style.backgroundColor = TOAST_COLORS[type];
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => {
            toast.classList.add('hiding');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }
    const showError = (message) => showNotification(message, 'error');
    const showSuccess = (message) => showNotification(message, 'success');

    // --- Gombok töltés közbeni állapota ---
    function setLoading(button, isLoading) {
        button.classList.toggle('loading', isLoading);
        button.disabled = isLoading;
    }

    // Átírja a gomb feliratát, és visszaad egy függvényt, ami mindent visszaállít
    function showBusy(button, busyText) {
        const label = button.querySelector('.btn-text');
        const originalText = label?.textContent;
        setLoading(button, true);
        if (label) {
            label.textContent = busyText;
            label.classList.add('loading-dots');
        }
        return () => {
            setLoading(button, false);
            if (label) {
                label.textContent = originalText;
                label.classList.remove('loading-dots');
            }
        };
    }

    // --- Modalok ---
    function openModal(id, lockScroll = true) {
        const modal = $(id);
        if (!modal) return;
        modal.classList.add('active');
        if (lockScroll) document.body.style.overflow = 'hidden';
    }

    function closeModal(id) {
        $(id)?.classList.remove('active');
        document.body.style.overflow = '';
    }

    const closeOnBackdropClick = (id, close) =>
        $(id)?.addEventListener('click', (e) => {
            if (e.target === e.currentTarget) close();
        });

    // A gomb csak akkor aktív, ha a mezőbe a megerősítő szót írták
    function requireTypedConfirmation(input, button, isConfirmed) {
        const update = () => {
            button.disabled = !isConfirmed(input.value);
        };
        input.value = '';
        input.oninput = update;
        update();
    }
    const isDeleteConfirmed = (value) => value === 'TÖRLÉS';

    const fireConfetti = (options) => {
        if (typeof confetti === 'function') confetti(options);
    };

    // ============================================================
    // ALAP UI: SERVICE WORKER, KORHATÁR, SÜTIK, KURZOR, GÖRGETÉS
    // ============================================================

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker
                .register('/sw.js')
                .catch((error) => console.error('Service Worker regisztráció sikertelen:', error));
        });
    }

    if (typeof Chart !== 'undefined') {
        Chart.defaults.color = '#e0e0e0';
        Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.2)';
    }

    if (localStorage.getItem('ageVerified') !== 'true') openModal('ageVerificationModal');

    window.verifyAge = function (isOver18) {
        if (!isOver18) {
            window.location.href = 'https://www.google.com';
            return;
        }
        localStorage.setItem('ageVerified', 'true');
        const modal = $('ageVerificationModal');
        modal.style.opacity = '0';
        setTimeout(() => {
            closeModal('ageVerificationModal');
            modal.style.opacity = '';
        }, 500);
        showSuccess('Jó szórakozást! Fogyassz felelősséggel! 🍺');
    };

    const cookieToast = $('cookieToast');
    if (cookieToast && !localStorage.getItem('cookieConsentSeen')) {
        setTimeout(() => (cookieToast.style.display = 'block'), 1000);
    }

    window.acceptCookies = function () {
        localStorage.setItem('cookieConsentSeen', 'true');
        if (!cookieToast) return;
        cookieToast.style.opacity = '0';
        setTimeout(() => (cookieToast.style.display = 'none'), 500);
    };

    window.togglePasswordVisibility = function (icon) {
        const input = icon.closest('.input-group').querySelector('input');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        input.classList.toggle('password-visible', show);
        icon.textContent = show ? '🙈' : '👁️';
    };

    // --- Söröskorsó kurzor ---
    const beerCursor = $('beerCursor');
    const cursor = { x: 0, y: 0, tilt: -15, framePending: false };
    const CLICKABLE_SELECTOR = [
        'button, a, input, select, textarea, label',
        '.auth-btn, .admin-btn, .header-btn, .stat-tab-btn, .recap-btn, .suggestion-item',
        '.switch-auth, .clear-search, .modal-close, .kpi-card, .chart-container'
    ].join(',');

    const isCursorActive = () => document.body.classList.contains('custom-cursor-active');
    const isHoveringClickable = () => document.body.classList.contains('hovering-clickable');

    function drawCursor(pose = isHoveringClickable() ? 'rotate(-35deg) scale(1.2)' : `rotate(${cursor.tilt}deg)`) {
        beerCursor.style.transform = `translate(${cursor.x}px, ${cursor.y}px) translate(-50%, -50%) ${pose}`;
    }

    document.addEventListener('mousemove', (e) => {
        cursor.x = e.clientX;
        cursor.y = e.clientY;
        if (cursor.framePending || !isCursorActive()) return;
        cursor.framePending = true;
        requestAnimationFrame(() => {
            cursor.framePending = false;
            drawCursor();
        });
    });

    document.addEventListener('mouseover', (e) => {
        if (!isCursorActive()) return;
        document.body.classList.toggle('hovering-clickable', Boolean(e.target.closest(CLICKABLE_SELECTOR)));
        drawCursor();
    });

    document.addEventListener('click', (e) => {
        if (!isCursorActive()) return;
        createBeerBubbles(e.clientX, e.clientY);
        if (!isHoveringClickable()) {
            drawCursor('rotate(-90deg) scale(0.9)'); // koccintás
            setTimeout(drawCursor, 150);
        }
    });

    const BUBBLE_COLORS = ['rgba(255, 255, 255, 0.8)', 'rgba(255, 198, 0, 0.6)', 'rgba(255, 255, 255, 0.5)'];

    function createBeerBubbles(x, y) {
        for (let i = 0; i < 8; i++) {
            const size = 5 + Math.random() * 10;
            const bubble = document.createElement('div');
            bubble.className = 'beer-bubble';
            bubble.style.cssText = `
                left: ${x}px; top: ${y}px; width: ${size}px; height: ${size}px;
                --tx: ${(Math.random() - 0.5) * 100}px; --ty: ${-(50 + Math.random() * 100)}px;
                background-color: ${BUBBLE_COLORS[Math.floor(Math.random() * BUBBLE_COLORS.length)]};`;
            document.body.appendChild(bubble);
            setTimeout(() => bubble.remove(), 600);
        }
    }

    // --- Görgetés: kurzor dőlése + fejléc feltöltődése (képkockánként legfeljebb egyszer) ---
    const stickyHeaders = document.querySelectorAll('.admin-header');
    let scrollFramePending = false;

    function applyScrollEffects() {
        scrollFramePending = false;

        const headerFill = Math.min(window.scrollY / 300, 1);
        stickyHeaders.forEach((header) => {
            header.style.setProperty('--fill-percent', headerFill);
            header.classList.toggle('filled', headerFill >= 1);
        });

        if (!isCursorActive()) return;
        const scrollable = document.body.scrollHeight - window.innerHeight;
        const progress = scrollable > 0 ? Math.min(Math.max(window.scrollY / scrollable, 0), 1) : 0;
        cursor.tilt = -15 - progress * 55; // -15° fentről, -70° az oldal alján
        drawCursor();
    }

    window.addEventListener(
        'scroll',
        () => {
            if (scrollFramePending) return;
            scrollFramePending = true;
            requestAnimationFrame(applyScrollEffects);
        },
        { passive: true }
    );

    // --- Kártyák beúszása görgetéskor ---
    const revealObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.classList.add('visible');
                revealObserver.unobserve(entry.target);
            });
        },
        { threshold: 0.1 }
    );

    function initScrollAnimation() {
        document.querySelectorAll('.card, .stat-card, .kpi-card, .chart-container').forEach((el) => {
            el.classList.add('reveal-on-scroll');
            if (!el.classList.contains('visible')) revealObserver.observe(el);
        });
    }

    // Oldalsáv valódi magassága (Windows tálca miatt); mobilon a CSS dönt
    function fixSidebarHeight() {
        const sidebar = document.querySelector('.dashboard-sidebar');
        if (!sidebar) return;
        const height = window.innerWidth <= 768 ? '' : `${window.innerHeight}px`;
        sidebar.style.height = height;
        sidebar.style.maxHeight = height;
    }
    window.addEventListener('load', fixSidebarHeight);
    window.addEventListener('resize', fixSidebarHeight);

    // --- Internetkapcsolat ---
    window.addEventListener('offline', () => {
        showError('Már nem vagy az internetre csatlakoztatva! (Offline mód)');
        document.body.style.filter = 'grayscale(0.5)';
    });
    window.addEventListener('online', () => {
        showSuccess('Újra online vagy! 🌐');
        document.body.style.filter = '';
        if (userView.style.display !== 'none') loadUserData();
    });

    function requireOnline() {
        if (navigator.onLine) return true;
        showError('Nincs internetkapcsolat! Kérlek csatlakozz a hálózatra a mentéshez.');
        return false;
    }

    // ============================================================
    // ÁLLAPOT
    // ============================================================

    const adminView = $('adminView');
    const guestView = $('guestView');
    const userView = $('userView');
    const loginCard = $('loginCard');
    const registerCard = $('registerCard');

    let beersData = []; // admin: összes sör
    let usersData = []; // admin: összes felhasználó
    let filteredBeers = [];
    let currentUserBeers = [];
    let currentUserDrinks = [];
    let currentConsMap = {}; // { beerId: { count, totalDl } }
    let currentConsEntries = [];
    let allRecommendationsData = [];

    // ============================================================
    // BELÉPÉS, REGISZTRÁCIÓ, FIÓK
    // ============================================================

    let tempLoginEmail = ''; // a 2FA belépés két lépése között

    // Közös lezárás minden belépési módhoz (jelszó, 2FA, Google)
    function completeLogin({ token, user }) {
        localStorage.setItem('userToken', token);
        setUserData(user);
        if (user.settings && Object.keys(user.settings).length > 0) {
            applyCloudSettings(user.settings, user.email);
        } else {
            syncSettingsToCloud(); // még nincs felhőbeli beállítás
        }
    }

    async function handleAdminLogin(e) {
        e.preventDefault();
        const pinInput = $('adminPassword');
        if (pinInput.value.length < 4) {
            showError('A PIN kód túl rövid!');
            return;
        }

        const submitBtn = e.target.querySelector('.auth-btn');
        setLoading(submitBtn, true);
        try {
            const result = await api('GET_DATA', { pin: pinInput.value }, { auth: false });
            beersData = result.beers || [];
            usersData = result.users || [];

            if (result.adminToken) {
                localStorage.setItem('userToken', result.adminToken);
                setUserData({ name: 'Adminisztrátor', email: 'admin@sortablazat.hu', isAdmin: true });
            }
            pinInput.value = '';
            showSuccess('Sikeres Admin belépés! 🔓');
            setTimeout(() => {
                closeModal('adminModal');
                switchToAdminView();
            }, 1000);
        } catch (error) {
            showError(error.message || 'Hibás PIN kód!');
            pinInput.style.borderColor = '#ff4444';
            setTimeout(() => (pinInput.style.borderColor = ''), 500);
        } finally {
            setLoading(submitBtn, false);
        }
    }

    async function handleGuestLogin(e) {
        e.preventDefault();
        if (!requireOnline()) return;

        const restore = showBusy(e.target.querySelector('.auth-btn'), 'Bejelentkezés folyamatban');
        try {
            const result = await api(
                'LOGIN_USER',
                { email: $('loginEmail').value, password: $('loginPassword').value },
                { auth: false }
            );

            if (result.require2fa) {
                tempLoginEmail = result.tempEmail;
                openModal('login2FAModal', false);
                setTimeout(() => $('login2FACode').focus(), 100);
                return;
            }

            completeLogin(result);
            showSuccess(`Sikeres bejelentkezés, ${result.user.name}!`);
            setTimeout(switchToUserView, 1000);
        } catch (error) {
            showError(error.message || 'Hibás e-mail cím vagy jelszó!');
        } finally {
            restore();
        }
    }

    async function handle2FALogin(e) {
        e.preventDefault();
        const codeInput = $('login2FACode');
        const btn = e.target.querySelector('button');
        const originalText = btn.textContent;
        btn.textContent = 'Ellenőrzés...';
        btn.disabled = true;

        try {
            const result = await api(
                'VERIFY_2FA_LOGIN',
                { email: tempLoginEmail, token: codeInput.value },
                { auth: false }
            );
            completeLogin(result);
            closeModal('login2FAModal');
            showSuccess('Sikeres belépés!');
            switchToUserView();
        } catch (error) {
            showError(error.message || 'Hibás kód!');
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
            codeInput.value = '';
        }
    }

    const PASSWORD_RULES = [
        [(p) => p.length >= 8, 'A jelszónak legalább 8 karakter hosszúnak kell lennie!'],
        [(p) => /\d/.test(p), 'A jelszónak tartalmaznia kell legalább egy számot!'],
        [
            (p) => /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(p),
            'A jelszónak tartalmaznia kell legalább egy speciális karaktert!'
        ]
    ];

    async function handleGuestRegister(e) {
        e.preventDefault();
        const password = $('registerPassword').value;

        const brokenRule = PASSWORD_RULES.find(([isValid]) => !isValid(password));
        if (brokenRule) return showError(brokenRule[1]);
        if (password !== $('registerPasswordConfirm').value) return showError('A két jelszó nem egyezik!');
        if (!$('registerTerms').checked) {
            return showError('A regisztrációhoz el kell fogadnod az Adatvédelmi Tájékoztatót!');
        }

        const restore = showBusy(e.target.querySelector('.auth-btn'), 'Regisztráció folyamatban');
        try {
            const result = await api(
                'REGISTER_USER',
                { name: $('registerName').value, email: $('registerEmail').value, password },
                { auth: false }
            );
            registerCard.classList.remove('active');
            if (result.recoveryCode) {
                $('newRecoveryCodeDisplay').textContent = result.recoveryCode;
                openModal('recoveryCodeModal', false);
            } else {
                showSuccess('Sikeres regisztráció!');
                setTimeout(() => loginCard.classList.add('active'), 300);
            }
        } catch (error) {
            showError(error.message || 'A regisztráció sikertelen.');
        } finally {
            restore();
        }
    }

    document.querySelectorAll('.switch-auth').forEach((link) => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const toRegister = link.dataset.target === 'register';
            const [from, to] = toRegister ? [loginCard, registerCard] : [registerCard, loginCard];
            from.classList.remove('active');
            setTimeout(() => to.classList.add('active'), 300);
        });
    });

    window.copyRecoveryCode = async function () {
        try {
            await navigator.clipboard.writeText($('newRecoveryCodeDisplay').textContent);
            const feedback = $('copyFeedback');
            feedback.style.opacity = '1';
            setTimeout(() => (feedback.style.opacity = '0'), 2000);
        } catch (error) {
            console.error('Nem sikerült másolni', error);
        }
    };

    window.closeRecoveryModal = function () {
        closeModal('recoveryCodeModal');
        if (userView.style.display !== 'none') return; // Google-fiók átvétele után már bent van
        setTimeout(() => loginCard.classList.add('active'), 300);
    };

    // --- Elfelejtett jelszó ---
    window.openForgotModal = function () {
        loginCard.classList.remove('active');
        openModal('forgotPasswordModal', false);
    };
    window.closeForgotModal = function () {
        closeModal('forgotPasswordModal');
        loginCard.classList.add('active');
    };

    async function handleForgotPassword(e) {
        e.preventDefault();
        const form = e.target;
        const newPassword = $('forgotNewPassword').value;

        if (newPassword !== $('forgotNewPasswordConfirm').value) {
            showError('A két jelszó nem egyezik!');
            $('forgotNewPassword').value = '';
            $('forgotNewPasswordConfirm').value = '';
            return;
        }
        if (newPassword.length < 8) return showError('Az új jelszó túl rövid (min. 8 karakter)!');

        const restore = showBusy(form.querySelector('.auth-btn'), 'Mentés folyamatban');
        try {
            const result = await api(
                'RESET_PASSWORD',
                { email: $('forgotEmail').value, recoveryCode: $('forgotRecoveryCode').value, newPassword },
                { auth: false }
            );
            showSuccess(result.message);
            closeForgotModal();
            form.reset();
        } catch (error) {
            showError(error.message || 'Hiba történt.');
        } finally {
            restore();
        }
    }

    // --- Jelszómódosítás ---
    async function handleChangePassword(e) {
        e.preventDefault();
        const form = e.target;
        const newPassword = $('newPassword').value;
        if (newPassword !== $('newPasswordConfirm').value) return showError('Az új jelszavak nem egyeznek!');
        const brokenRule = PASSWORD_RULES.find(([isValid]) => !isValid(newPassword));
        if (brokenRule) return showError(brokenRule[1]);

        const restore = showBusy(form.querySelector('.action-btn'), 'Mentés folyamatban');
        try {
            const result = await api('CHANGE_PASSWORD', { oldPassword: $('currentPassword').value, newPassword });
            // A régi token a jelszócserével érvényét vesztette (a többi eszköz így kilép)
            if (result.token) localStorage.setItem('userToken', result.token);
            showSuccess('Jelszó sikeresen módosítva!');
            form.reset();
        } catch (error) {
            showError(error.message || 'Nem sikerült a jelszó módosítása.');
        } finally {
            restore();
        }
    }

    // --- Google fiók ---
    const GOOGLE_CLIENT_ID = '150385298353-bq6vu49q2rh1lvkbblfa3hf67nun0adl.apps.googleusercontent.com';

    window.addEventListener('load', () => {
        if (typeof google === 'undefined') return;
        google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: handleGoogleResponse });
        const container = $('googleLoginBtn');
        if (container) {
            google.accounts.id.renderButton(container, {
                theme: 'filled_black',
                size: 'large',
                width: '250',
                text: 'signin_with'
            });
        }
    });

    // Bejelentkezve összeköti a fiókot, vendégként beléptet
    async function handleGoogleResponse({ credential }) {
        const isLoggedIn = userView.style.display !== 'none';
        try {
            if (isLoggedIn) {
                const result = await api('LINK_GOOGLE_ACCOUNT', { token: credential });
                showSuccess(result.message);
                patchUserData({ isGoogleLinked: true });
                updateSettingsUI();
            } else {
                await loginWithGoogle({ token: credential });
            }
        } catch (error) {
            if (error.details?.needsPassword) {
                pendingGoogleToken = credential;
                $('googleLinkPassword').value = '';
                openModal('googleLinkModal', false);
                return;
            }
            showError(error.message || (isLoggedIn ? 'Hiba az összekötéskor' : 'Sikertelen Google belépés'));
        }
    }

    async function loginWithGoogle(payload) {
        const result = await api('GOOGLE_LOGIN', payload, { auth: false });
        completeLogin(result);
        closeGoogleLinkModal();
        showSuccess(`Sikeres belépés Google-lel! Szia ${result.user.name}!`);
        switchToUserView();
        if (result.recoveryCode) {
            // Átvett fiók: a régi helyreállító kód is megszűnt
            $('newRecoveryCodeDisplay').textContent = result.recoveryCode;
            openModal('recoveryCodeModal', false);
        }
    }

    // Az e-mail-címhez már van fiók: jelszóval összeköthető, vagy a cím tulajdonosa átveheti
    let pendingGoogleToken = '';

    async function linkGoogleAtLogin(button, proof) {
        const restore = showBusy(button, 'Belépés folyamatban');
        try {
            await loginWithGoogle({ token: pendingGoogleToken, ...proof });
        } catch (error) {
            showError(error.message || 'Sikertelen Google belépés');
        } finally {
            restore();
        }
    }

    $('googleLinkForm').addEventListener('submit', (e) => {
        e.preventDefault();
        linkGoogleAtLogin(e.target.querySelector('.auth-btn'), { password: $('googleLinkPassword').value });
    });

    window.takeOverGoogleAccount = function (button) {
        const question =
            'Átveszed a fiókot? A régi jelszó és helyreállító kód megszűnik, és minden más eszköz kilép. Az adatok megmaradnak.';
        if (confirm(question)) linkGoogleAtLogin(button, { takeOver: true });
    };

    window.closeGoogleLinkModal = function () {
        pendingGoogleToken = '';
        closeModal('googleLinkModal');
    };

    window.unlinkGoogleAccount = async function () {
        if (!confirm('Biztosan meg akarod szüntetni a kapcsolatot a Google fiókoddal?')) return;
        const btn = document.querySelector('#googleLinkBtn button');
        if (btn) {
            btn.textContent = 'Bontás...';
            btn.disabled = true;
        }
        try {
            const result = await api('UNLINK_GOOGLE_ACCOUNT');
            showSuccess(result.message);
            patchUserData({ isGoogleLinked: false });
        } catch (error) {
            showError(error.message || 'Hiba a leválasztáskor.');
        }
        updateSettingsUI(); // újrarajzolja a gombot a tényleges állapot szerint
    };

    // --- Kétlépcsős azonosítás (2FA) ---
    const user2FAToggle = $('user2FAToggle');
    let temp2FASecret = '';

    // A kapcsoló csak a szerver visszaigazolása után vált át ténylegesen
    user2FAToggle?.addEventListener('change', async () => {
        const turnOn = user2FAToggle.checked;
        user2FAToggle.checked = !turnOn;
        if (!turnOn) return openDisable2FAModal();

        try {
            const result = await api('MANAGE_2FA', { subAction: 'GENERATE' });
            if (!result.qrCode) return;
            $('qrCodeImage').src = result.qrCode;
            $('manualSecret').textContent = result.secret;
            temp2FASecret = result.secret;
            openModal('setup2FAModal', false);
        } catch {
            showError('Hiba a 2FA generálásakor.');
        }
    });

    $('confirm2FABtn').addEventListener('click', async () => {
        const code = $('setup2FACode').value;
        if (code.length < 6) return showError('Add meg a 6 jegyű kódot!');
        try {
            await api('MANAGE_2FA', { subAction: 'ENABLE', code, secret: temp2FASecret });
            showSuccess('2FA sikeresen bekapcsolva!');
            close2FAModal();
            user2FAToggle.checked = true;
            patchUserData({ has2FA: true });
        } catch (error) {
            showError(error.message || 'Hibás kód!');
        }
    });

    window.close2FAModal = function () {
        closeModal('setup2FAModal');
        $('setup2FACode').value = '';
    };

    // 6 jegyű 2FA kód vagy a hosszabb helyreállító kód
    const isDisable2FAConfirmed = (value) => value.trim().length >= 6;

    window.openDisable2FAModal = function () {
        requireTypedConfirmation($('disable2FACode'), $('finalDisable2FABtn'), isDisable2FAConfirmed);
        openModal('disable2FAModal');
    };
    window.closeDisable2FAModal = () => closeModal('disable2FAModal');

    window.confirmDisable2FA = async function () {
        const code = $('disable2FACode').value;
        if (!isDisable2FAConfirmed(code)) return;
        const btn = $('finalDisable2FABtn');
        const originalText = btn.textContent;
        btn.textContent = 'Kikapcsolás...';
        btn.disabled = true;
        try {
            await api('MANAGE_2FA', { subAction: 'DISABLE', code });
            showSuccess('2FA sikeresen kikapcsolva! 🔓');
            closeDisable2FAModal();
            user2FAToggle.checked = false;
            patchUserData({ has2FA: false });
        } catch (error) {
            showError(error.message || 'Nem sikerült kikapcsolni a 2FA-t.');
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    };

    // --- Fiók törlése ---
    function openDeleteAccountModal() {
        requireTypedConfirmation($('deleteConfirmationInput'), $('finalDeleteBtn'), isDeleteConfirmed);
        openModal('deleteAccountModal', false);
    }
    window.closeDeleteModal = () => closeModal('deleteAccountModal');

    window.confirmDeleteAccount = async function () {
        if (!isDeleteConfirmed($('deleteConfirmationInput').value)) return;
        const btn = $('finalDeleteBtn');
        const originalText = btn.textContent;
        btn.textContent = 'Törlés folyamatban...';
        setLoading(btn, true);
        try {
            await api('DELETE_USER');
            closeDeleteModal();
            alert('A fiókodat és minden adatodat töröltük. Viszlát! 👋');
            switchToGuestView();
        } catch (error) {
            showError(error.message || 'A fiók törlése nem sikerült.');
        } finally {
            setLoading(btn, false);
            btn.textContent = originalText;
        }
    };

    // ============================================================
    // NÉZETVÁLTÁS
    // ============================================================

    const DEFAULT_BACKGROUND = 'linear-gradient(135deg, #1f005c 0%, #10002b 50%, #000 100%)';

    function showView(activeView) {
        [guestView, userView, adminView].forEach((view) => {
            view.style.display = view === activeView ? 'block' : 'none';
        });
        $('guestSupportBtn').style.display = activeView === guestView ? 'block' : 'none';
        document.body.classList.toggle('user-view-active', activeView === userView);
        document.body.style.background = DEFAULT_BACKGROUND;
        document.body.style.backgroundAttachment = 'fixed';
        loadThemeFromStorage(); // a mentett téma felülírja az alap hátteret
    }

    function switchToGuestView() {
        document.body.classList.remove('custom-cursor-active');
        localStorage.removeItem('userToken');
        localStorage.removeItem('userData');

        // Az előző felhasználó adatai nem maradhatnak a memóriában és a felületen
        currentUserBeers = [];
        currentUserDrinks = [];
        currentConsMap = {};
        currentConsEntries = [];
        beersData = [];
        usersData = [];
        filteredBeers = [];
        allRecommendationsData = [];

        $('achievementsGrid').innerHTML = '';
        $('achievementProgressText').textContent = '';
        Object.assign($('achievementProgressBar').style, { width: '0%', background: '#bdc3c7' });
        $('currentLevelDisplay').textContent = '-';
        Object.assign($('currentLevelDisplay').style, { background: 'transparent', boxShadow: 'none' });
        $('userWelcomeMessage').textContent = ''; // a rang jelvényt is eltávolítja
        $('liveSearchInput').value = '';
        hideSearchSuggestions();

        showView(guestView);
    }

    function switchToUserView() {
        showView(userView);

        // Az új felhasználó adatainak betöltéséig ne látszódjanak régi ajánlások
        allRecommendationsData = [];
        $('recommendationsList').innerHTML = '<div class="recap-spinner"></div>';

        initViewSettings();
        updateSettingsUI();
        fixSidebarHeight();
        initScrollAnimation();
        loadDashboard();

        setTimeout(checkPolicyUpdate, 1000);
        setTimeout(maybeShowLeaderboardAnnouncement, 1200);
    }

    function switchToAdminView() {
        showView(adminView);
        loadAdminData();
        updateSettingsUI();
    }

    // A fülekhez tartozó adatokat csak megnyitáskor töltjük be
    const TAB_LOADERS = {
        'user-ideas-content': loadUserIdeas,
        'user-recommendations-content': loadRecommendations,
        'user-consumption-content': loadConsBeerList,
        'user-leaderboard-content': loadLeaderboard,
        'user-stats-content': () => setTimeout(updateMyStatistics, 100), // a grafikonhoz már látszania kell a panelnek
        'admin-ideas-content': loadAllIdeasForAdmin,
        'admin-tickets-content': loadAdminTickets,
        'admin-moderation-content': loadModerationTasks,
        'admin-beers-content': loadAdminData
    };

    function initTabs(view) {
        const buttons = view.querySelectorAll('.main-tab-btn, .nav-item[data-tab-content]');
        const panes = view.querySelectorAll('.main-tab-pane');
        const mobileTitle = view.querySelector('.dashboard-topbar h3');

        buttons.forEach((button) => {
            button.addEventListener('click', () => {
                const paneId = button.dataset.tabContent;
                buttons.forEach((b) => b.classList.toggle('active', b === button));
                panes.forEach((pane) => pane.classList.toggle('active', pane.id === paneId));

                const label = button.querySelector('.label');
                if (mobileTitle && label) mobileTitle.textContent = label.textContent;

                TAB_LOADERS[paneId]?.();
            });
        });
    }

    // ============================================================
    // SAJÁT ADATOK BETÖLTÉSE ÉS MENTÉSE
    // ============================================================

    // A söröknek és italoknak ugyanaz a logikája – csak ezekben térnek el
    const COLLECTIONS = {
        beer: {
            label: 'Sör',
            nameField: 'beerName',
            categoryField: 'type',
            percentageField: 'beerPercentage',
            fields: ['Name', 'Type', 'Location', 'Percentage', 'Look', 'Smell', 'Taste', 'Notes'],
            loadAction: 'GET_USER_BEERS',
            addAction: 'ADD_USER_BEER',
            editAction: 'EDIT_USER_BEER',
            tableBody: $('userBeerTableBody'),
            pane: $('user-beers-content'),
            colspan: 10,
            emptyText: 'Még nem értékeltél egy sört sem (vagy nincs találat).',
            limitText: 'sör. (Növeld a limitet a beállításokban az összes megtekintéséhez)',
            loadError: 'Nem sikerült betölteni a söreidet.',
            addError: 'Nem sikerült a sört hozzáadni.',
            getItems: () => currentUserBeers,
            setItems: (items) => (currentUserBeers = items),
            reload: () => loadUserData()
        },
        drink: {
            label: 'Ital',
            nameField: 'drinkName',
            categoryField: 'category',
            percentageField: 'drinkPercentage',
            fields: ['Name', 'Category', 'Type', 'Location', 'Percentage', 'Look', 'Smell', 'Taste', 'Notes'],
            loadAction: 'GET_USER_DRINKS',
            addAction: 'ADD_USER_DRINK',
            editAction: 'EDIT_USER_DRINK',
            tableBody: $('userDrinkTableBody'),
            pane: $('user-drinks-content'),
            colspan: 12,
            emptyText: 'Még nem értékeltél egy italt sem.',
            limitText: 'ital. (Növeld a limitet a beállításokban)',
            loadError: 'Nem sikerült betölteni az italaidat.',
            addError: 'Nem sikerült az italt hozzáadni.',
            getItems: () => currentUserDrinks,
            setItems: (items) => (currentUserDrinks = items),
            reload: () => loadUserDrinks()
        }
    };

    // Űrlapmező neve → API mező neve (Name → beerName, Percentage → drinkPercentage, Look → look)
    const apiFieldName = (kind, field) =>
        field === 'Name' || field === 'Percentage' ? `${kind}${field}` : field.toLowerCase();

    function readItemForm(kind, prefix) {
        const values = {};
        COLLECTIONS[kind].fields.forEach((field) => {
            const { value } = $(`${prefix}${field}`);
            values[apiFieldName(kind, field)] = field === 'Percentage' ? value || 0 : value;
        });
        return values;
    }

    // Egy lista letöltése, kirajzolása és a fejléc számainak frissítése
    async function fetchCollection(kind) {
        const collection = COLLECTIONS[kind];
        const items = await api(collection.loadAction);
        // originalIndex: a szerver ez alapján azonosítja a tételt rendezés és szűrés után is
        collection.setItems(items.map((item, originalIndex) => ({ ...item, originalIndex })));
        renderSortedCollection(kind);
        updateHeaderStats(kind);
    }

    // Minden, ami a sörök és italok együttes listájából számolódik
    async function refreshDerivedData() {
        await checkAchievements();
        renderAchievements();
        // Rejtett panelre fölösleges grafikont rajzolni: a fül megnyitásakor úgyis frissül
        if ($('user-stats-content').classList.contains('active')) updateMyStatistics();
    }

    async function reloadCollection(kind) {
        if (!navigator.onLine || !getUserData()) return;
        try {
            await fetchCollection(kind);
            await refreshDerivedData();
        } catch (error) {
            handleApiError(error, COLLECTIONS[kind].loadError);
        }
    }

    async function loadUserData() {
        await reloadCollection('beer');
        await loadConsumptionData();
    }
    const loadUserDrinks = () => reloadCollection('drink');

    // Belépés utáni első betöltés: minden lista párhuzamosan, az összesítés egyszer
    async function loadDashboard() {
        const userData = getUserData();
        if (!userData || !navigator.onLine) return;
        $('userWelcomeMessage').textContent = `Szia, ${userData.name}!`;
        updateHeaderBadge();
        updateStreakDisplay();
        loadRecommendations();
        try {
            // Előbb a felhőben tárolt eredmények kellenek, csak utána jöhet az új eredmények ellenőrzése
            await Promise.all([
                fetchCollection('beer'),
                fetchCollection('drink'),
                loadConsumptionData(),
                refreshUserData()
            ]);
            await refreshDerivedData();
        } catch (error) {
            handleApiError(error, COLLECTIONS.beer.loadError);
        }
    }

    // Széria, eredmények, rang és beállítások frissítése a felhőből
    async function refreshUserData() {
        try {
            const { streak, achievements, badge, settings } = await api('REFRESH_USER_DATA');
            const userData = getUserData();
            if (!userData) return; // közben kijelentkezett
            patchUserData({ streak, achievements, badge, ...(settings && { settings }) });
            applyCloudSettings(settings, userData.email);
            updateStreakDisplay();
            updateHeaderBadge();
            renderAchievements();
            updateSettingsUI();
        } catch (error) {
            console.error('Hiba az adatok frissítésekor:', error);
        }
    }

    async function loadConsumptionData() {
        try {
            const data = await api('GET_CONSUMPTIONS');
            currentConsMap = data.map || {};
            currentConsEntries = data.entries || [];
        } catch {
            currentConsMap = {};
            currentConsEntries = [];
        }
    }

    // --- Új tétel hozzáadása ---
    function initAddForm(kind) {
        const { label, addAction, addError, reload } = COLLECTIONS[kind];
        const form = $(`add${capitalize(kind)}Form`);
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!requireOnline()) return;
            const restore = showBusy(form.querySelector('.auth-btn'), 'Mentés folyamatban');
            try {
                await api(addAction, readItemForm(kind, kind));
                showSuccess(`${label} sikeresen hozzáadva!`);
                form.reset();
                closeAddModal(kind);
                reload().then(refreshUserData);
            } catch (error) {
                handleApiError(error, addError);
            } finally {
                restore();
            }
        });
    }

    // --- Szerkesztés ---
    function openEditModal(kind, index) {
        const { fields, getItems } = COLLECTIONS[kind];
        const item = getItems()[index];
        if (!item) return;
        const prefix = `edit${capitalize(kind)}`;
        $(`${prefix}Index`).value = index;
        fields.forEach((field) => {
            const isScore = ['Percentage', 'Look', 'Smell', 'Taste'].includes(field);
            $(`${prefix}${field}`).value = item[apiFieldName(kind, field)] || (isScore ? 0 : '');
        });
        openModal(`${prefix}Modal`, false);
    }

    function closeEditModal(kind) {
        closeModal(`edit${capitalize(kind)}Modal`);
        $(`edit${capitalize(kind)}Form`).reset();
    }

    function initEditForm(kind) {
        const { label, editAction, reload } = COLLECTIONS[kind];
        const prefix = `edit${capitalize(kind)}`;
        $(`${prefix}Form`).addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = e.target.querySelector('.auth-btn');
            setLoading(submitBtn, true);
            try {
                await api(editAction, {
                    index: parseInt($(`${prefix}Index`).value, 10),
                    ...readItemForm(kind, prefix)
                });
                showSuccess(`${label} sikeresen módosítva!`);
                closeEditModal(kind);
                reload();
            } catch (error) {
                showError(error.message || 'Nem sikerült módosítani.');
            } finally {
                setLoading(submitBtn, false);
            }
        });
    }

    window.openEditBeerModal = (index) => openEditModal('beer', index);
    window.closeEditBeerModal = () => closeEditModal('beer');
    window.openEditDrinkModal = (index) => openEditModal('drink', index);
    window.closeEditDrinkModal = () => closeEditModal('drink');

    window.openAddModal = function (type) {
        closeFabMenu();
        openModal(`add${capitalize(type)}Modal`);
    };
    window.closeAddModal = (type) => closeModal(`add${capitalize(type)}Modal`);

    // --- Teljes adatlap ---
    function openViewModal(kind, index) {
        const { nameField, percentageField, getItems } = COLLECTIONS[kind];
        const item = getItems()[index];
        if (!item) return;

        const prefix = `view${capitalize(kind)}`;
        const texts = {
            Name: item[nameField],
            Type: item.type || 'N/A',
            Location: item.location || '-',
            Percentage: item[percentageField] ? `${item[percentageField]}%` : '-',
            Date: formatDate(item.date, '-'),
            Look: item.look || 0,
            Smell: item.smell || 0,
            Taste: item.taste || 0,
            Total: item.totalScore || 0,
            Avg: toNumber(item.avg).toFixed(2)
        };
        if (kind === 'drink') texts.Category = item.category || 'N/A';
        Object.entries(texts).forEach(([field, text]) => ($(`${prefix}${field}`).textContent = text));

        const notes = String(item.notes || '').trim();
        $(`${prefix}Notes`).innerHTML = escapeHtml(notes).replace(/\n/g, '<br>');
        $(`${prefix}NotesSection`).style.display = notes ? 'block' : 'none';
        openModal(`${prefix}Modal`);
    }

    window.openViewBeerModal = (index) => openViewModal('beer', index);
    window.closeViewBeerModal = () => closeModal('viewBeerModal');
    window.openViewDrinkModal = (index) => openViewModal('drink', index);
    window.closeViewDrinkModal = () => closeModal('viewDrinkModal');

    // ============================================================
    // FEJLÉC
    // ============================================================

    function updateHeaderStats(kind) {
        const items = COLLECTIONS[kind].getItems();
        const [countId, avgId] =
            kind === 'beer' ? ['headerBeerCount', 'headerAvgScore'] : ['headerDrinkCount', 'headerDrinkAvgScore'];
        $(countId).textContent = items.length;
        $(avgId).textContent = items.length ? averageOf(items).toFixed(2) : '0.0';
    }

    function updateStreakDisplay() {
        const streak = getUserData()?.streak;
        if (!streak) return;
        $('headerStreakCount').textContent = streak.current;
        document.querySelector('.streak-container')?.classList.toggle('streak-inactive', !(streak.current > 0));
    }

    function updateHeaderBadge() {
        const badge = getUserData()?.badge;
        const welcome = $('userWelcomeMessage');
        welcome.querySelector('.user-badge-display')?.remove();
        if (!badge) return;
        const badgeEl = document.createElement('span');
        badgeEl.className = 'user-badge-display';
        badgeEl.textContent = badge;
        welcome.appendChild(badgeEl);
    }

    const userHeader = $('userHeader');
    const headerToggleBtn = $('headerToggleBtn');

    function setHeaderCollapsed(collapsed) {
        userHeader.classList.toggle('manual-collapsed', collapsed);
        headerToggleBtn.classList.toggle('rotated', collapsed);
        document.body.classList.toggle('header-is-collapsed', collapsed);
        localStorage.setItem('headerCollapsedPreference', collapsed);
    }

    headerToggleBtn.addEventListener('click', () => {
        setHeaderCollapsed(!userHeader.classList.contains('manual-collapsed'));
        syncSettingsToCloud();
    });
    if (localStorage.getItem('headerCollapsedPreference') === 'true') setHeaderCollapsed(true);

    // ============================================================
    // SAJÁT LISTÁK: KIRAJZOLÁS, RENDEZÉS, KERESÉS
    // ============================================================

    const ROW_CELLS = {
        beer: (beer) => `
            <td data-label="Sör neve" class="mobile-card-title">${escapeHtml(beer.beerName)}</td>
            <td data-label="Főzési hely">${escapeHtml(beer.location)}</td>
            <td data-label="Alkohol %">${escapeHtml(beer.beerPercentage || 0)}%</td>`,
        drink: (drink) => `
            <td data-label="Ital neve" class="mobile-card-title">${escapeHtml(drink.drinkName)}</td>
            <td data-label="Kategória">${escapeHtml(drink.category)}</td>
            <td data-label="Típus">${escapeHtml(drink.type)}</td>
            <td data-label="Hely">${escapeHtml(drink.location)}</td>
            <td data-label="Alkohol %">${drink.drinkPercentage ? `${escapeHtml(drink.drinkPercentage)}%` : '-'}</td>`
    };

    function rowHtml(kind, item) {
        const Kind = capitalize(kind);
        const average =
            kind === 'beer'
                ? toNumber(item.avg)
                : (toNumber(item.look) + toNumber(item.smell) + toNumber(item.taste)) / 3;
        return `
            <tr>
                <td data-label="Dátum">${formatDate(item.date, 'N/A')}</td>
                ${ROW_CELLS[kind](item)}
                <td data-label="Külalak">${escapeHtml(item.look || 0)}</td>
                <td data-label="Illat">${escapeHtml(item.smell || 0)}</td>
                <td data-label="Íz">${escapeHtml(item.taste || 0)}</td>
                <td data-label="Összpontszám">${escapeHtml(item.totalScore || 0)}</td>
                <td data-label="Átlag" class="average-cell">${average.toFixed(2)}</td>
                <td data-label="Művelet" class="action-buttons-cell">
                    <button class="view-btn" onclick="openView${Kind}Modal(${item.originalIndex})" title="Teljes adat">👁️</button>
                    <button class="edit-btn" onclick="openEdit${Kind}Modal(${item.originalIndex})">✏️</button>
                    <button class="delete-btn-mini" onclick="deleteUser${Kind}(${item.originalIndex})">🗑️</button>
                </td>
            </tr>`;
    }

    function renderCollection(kind, items) {
        const { tableBody, colspan, emptyText, limitText } = COLLECTIONS[kind];
        if (items.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="${colspan}" class="no-results">${emptyText}</td></tr>`;
            return;
        }
        const limitSetting = localStorage.getItem('preferredListLimit') || '50';
        const limit = limitSetting === 'all' ? items.length : parseInt(limitSetting, 10);
        let html = items
            .slice(0, limit)
            .map((item) => rowHtml(kind, item))
            .join('');
        if (items.length > limit) {
            html += `<tr><td colspan="${colspan}" class="list-limit-info">...és még ${items.length - limit} db ${limitText}</td></tr>`;
        }
        tableBody.innerHTML = html;
    }

    // --- Rendezés ---
    const currentSort = { beer: null, drink: null }; // { column, direction, dataType }

    const SORT_VALUE = {
        number: toNumber,
        date: (value) => parseBeerDate(value)?.getTime() ?? 0,
        string: (value) => String(value ?? '').toLowerCase()
    };

    function sortItems(kind, items) {
        const sort = currentSort[kind];
        if (!sort) return items;
        const getValue = SORT_VALUE[sort.dataType] || SORT_VALUE.string;
        const sign = sort.direction === 'asc' ? 1 : -1;
        return [...items].sort((a, b) => {
            const valueA = getValue(a[sort.column]);
            const valueB = getValue(b[sort.column]);
            return valueA < valueB ? -sign : valueA > valueB ? sign : 0;
        });
    }

    // A teljes lista az aktuális keresés és rendezés szerint
    function renderSortedCollection(kind) {
        renderCollection(kind, sortItems(kind, findMatches(kind, getSearchTerm(kind))));
    }

    function initTableSorting(kind) {
        const headers = COLLECTIONS[kind].pane.querySelectorAll('.sortable');
        headers.forEach((header) => {
            header.addEventListener('click', () => {
                const { sort: column, type: dataType } = header.dataset;
                const previous = currentSort[kind];
                const direction = previous?.column === column && previous.direction === 'asc' ? 'desc' : 'asc';
                currentSort[kind] = { column, direction, dataType };
                headers.forEach((h) => h.classList.remove('sort-asc', 'sort-desc'));
                header.classList.add(`sort-${direction}`);
                renderSortedCollection(kind);
            });
        });
    }

    // --- Keresés (saját listák és az admin lista is ezt használja) ---
    const matchesTerm = (item, fields, term) =>
        fields.some((field) =>
            String(item[field] ?? '')
                .toLowerCase()
                .includes(term)
        );

    const getSearchTerm = (kind) =>
        $(`user${capitalize(kind)}SearchInput`)
            .value.trim()
            .toLowerCase();

    function findMatches(kind, term) {
        const { nameField, categoryField, getItems } = COLLECTIONS[kind];
        if (!term) return getItems();
        return getItems().filter((item) => matchesTerm(item, [nameField, categoryField, 'location', 'notes'], term));
    }

    function highlightSearchTerm(text, searchTerm) {
        if (!searchTerm) return escapeHtml(text);
        const pattern = new RegExp(`(${searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        // A zárójeles minta miatt a találatok a páratlan indexekre kerülnek
        return String(text ?? '')
            .split(pattern)
            .map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
            .join('');
    }

    function suggestionHtml({ text, icon, typeLabel }, searchTerm, isSelected = false) {
        return `
            <div class="suggestion-item ${isSelected ? 'selected' : ''}" data-text="${escapeHtml(text)}">
                <span class="suggestion-icon">${icon}</span>
                <span class="suggestion-text">${highlightSearchTerm(text, searchTerm)}</span>
                <span class="suggestion-type">${escapeHtml(typeLabel)}</span>
            </div>`;
    }

    function initUserSearch(kind) {
        const { nameField, categoryField, getItems } = COLLECTIONS[kind];
        const prefix = `user${capitalize(kind)}`;
        const input = $(`${prefix}SearchInput`);
        const clearBtn = $(`${prefix}ClearSearch`);
        const suggestionsBox = $(`${prefix}Suggestions`);
        const infoBox = $(`${prefix}ResultsInfo`);

        const update = () => {
            const term = getSearchTerm(kind);
            const total = getItems().length;
            const matches = findMatches(kind, term);

            clearBtn.style.display = term ? 'flex' : 'none';
            infoBox.style.color = !term ? '' : matches.length ? '#3498db' : '#e74c3c';
            if (!term) infoBox.textContent = `${total} tétel összesen`;
            else if (matches.length) infoBox.textContent = `${matches.length} találat ${total} tételből`;
            else infoBox.textContent = `Nincs találat: "${term}"`;

            const hasSuggestions = Boolean(term) && matches.length > 0;
            if (hasSuggestions) {
                suggestionsBox.innerHTML = matches
                    .slice(0, 5)
                    .map((item) => ({ text: item[nameField], icon: '🔍', typeLabel: item[categoryField] }))
                    .map((suggestion) => suggestionHtml(suggestion, term))
                    .join('');
            }
            suggestionsBox.style.display = hasSuggestions ? 'block' : 'none';
            renderSortedCollection(kind);
        };

        input.addEventListener('input', update);
        input.addEventListener('focus', () => {
            if (input.value.trim() && suggestionsBox.children.length) suggestionsBox.style.display = 'block';
        });
        input.addEventListener('blur', () => setTimeout(() => (suggestionsBox.style.display = 'none'), 200));
        clearBtn.addEventListener('click', () => {
            input.value = '';
            input.focus();
            update();
        });
        suggestionsBox.addEventListener('mousedown', (e) => {
            const item = e.target.closest('.suggestion-item');
            if (!item) return;
            e.preventDefault(); // a mező ne veszítse el a fókuszt
            input.value = item.dataset.text;
            update();
            suggestionsBox.style.display = 'none';
        });
    }

    // ============================================================
    // GRAFIKONOK
    // ============================================================

    const charts = {}; // canvas id → Chart példány

    function destroyChart(canvasId) {
        charts[canvasId]?.destroy();
        delete charts[canvasId];
    }

    // Az előző példányt mindig megsemmisíti, így nem halmozódnak a grafikonok a memóriában
    function drawChart(canvasId, { type, labels, dataset, options = {} }) {
        destroyChart(canvasId);
        if (typeof Chart === 'undefined') return;
        charts[canvasId] = new Chart($(canvasId).getContext('2d'), {
            type,
            data: { labels, datasets: [dataset] },
            options: { responsive: true, maintainAspectRatio: false, ...options }
        });
    }

    // Függőleges színátmenet a vonaldiagramok kitöltéséhez
    function verticalGradient(canvasId, height, rgb, opacity) {
        const gradient = $(canvasId).getContext('2d').createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, `rgba(${rgb}, ${opacity})`);
        gradient.addColorStop(1, `rgba(${rgb}, 0)`);
        return gradient;
    }

    // A legnagyobb kategóriák, a maradék "Egyéb" néven összevonva
    function topWithOthers(entries, limit) {
        const top = entries.slice(0, limit);
        const others = sumBy(entries.slice(limit), ([, count]) => count);
        return others > 0 ? [...top, ['Egyéb', others]] : top;
    }

    const labelsOf = (entries) => entries.map(([label]) => label);
    const valuesOf = (entries) => entries.map(([, value]) => value);
    const sortedEntries = (counts) => Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1));

    const AXIS_TICKS = { color: '#ccc' };
    const HIDDEN_LEGEND = { legend: { display: false } };
    const LIGHT_LEGEND = { legend: { labels: AXIS_TICKS } };
    const gridAxis = (opacity, extra = {}) => ({
        grid: { color: `rgba(255,255,255,${opacity})` },
        ticks: AXIS_TICKS,
        ...extra
    });
    const plainAxis = (ticks = {}) => ({ grid: { display: false }, ticks: { ...AXIS_TICKS, ...ticks } });

    // ============================================================
    // SAJÁT STATISZTIKÁK
    // ============================================================

    const STATS_TAB_KEYS = {
        overview: 'áttekintés',
        trends: 'idővonal',
        radar: 'ízvilág',
        consumption: 'fogyasztás',
        fun: 'fun'
    };

    window.switchStatsSubTab = function (tabName) {
        document.querySelectorAll('.stats-sub-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.textContent.toLowerCase().includes(STATS_TAB_KEYS[tabName]));
        });
        document.querySelectorAll('.stats-sub-pane').forEach((pane) => {
            pane.classList.toggle('active', pane.id === `stats-sub-${tabName}`);
        });
        if (tabName === 'consumption') setTimeout(renderConsumptionStats, 50);
    };

    function getScopedItems(scope) {
        if (scope === 'beer') return [...currentUserBeers];
        if (scope === 'drink') return [...currentUserDrinks];
        return [...currentUserBeers, ...currentUserDrinks];
    }

    const maxBy = (items, getValue) =>
        items.reduce((best, item) => (best === null || getValue(item) > getValue(best) ? item : best), null);

    function updateMyStatistics() {
        const items = getScopedItems($('statsScopeFilter').value);
        const setText = (id, text) => ($(id).textContent = text);

        const withAbv = items.filter((item) => itemAbv(item) > 0);
        const averageAbv = withAbv.length ? sumBy(withAbv, itemAbv) / withAbv.length : 0;
        const average = averageOf(items);

        setText('statTotalCount', items.length);
        setText('statTotalAvg', average.toFixed(2));
        setText('statAvgAbv', `${averageAbv.toFixed(1)}%`);
        if (items.length === 0) return;

        const strongest = maxBy(withAbv, itemAbv);
        const weakest = maxBy(withAbv, (item) => -itemAbv(item));
        setText('statStrongest', strongest ? itemName(strongest) : '-');
        setText('statStrongestVal', `${strongest ? itemAbv(strongest) : 0}%`);
        setText('statWeakest', weakest ? itemName(weakest) : '-');
        setText('statWeakestVal', `${weakest ? itemAbv(weakest) : 0}%`);

        const [topLocation, topLocationCount] =
            rankedCounts(
                items.filter((item) => item.location),
                (item) => item.location
            )[0] || [];
        setText('statTopLocation', topLocation || '-');
        setText('statTopLocationCount', topLocation ? `${topLocationCount} db` : '');

        const best = maxBy(items, (item) => toNumber(item.avg));
        setText('statHighScoreName', itemName(best));
        setText('statHighScoreVal', best.avg);

        const bestLook = maxBy(items, (item) => toNumber(item.look));
        const bestTaste = maxBy(items, (item) => toNumber(item.taste));
        setText('statBestLook', `${itemName(bestLook)} (${bestLook.look})`);
        setText('statBestTaste', `${itemName(bestTaste)} (${bestTaste.taste})`);

        renderMyStatsCharts(items, average, averageAbv);
    }

    function renderMyStatsCharts(items, average, averageAbv) {
        const categories = topWithOthers(
            rankedCounts(items, (item) => item.category || item.type || 'Egyéb'),
            6
        );
        drawChart('statCategoryChart', {
            type: 'doughnut',
            labels: labelsOf(categories),
            dataset: {
                data: valuesOf(categories),
                backgroundColor: ['#ff6384', '#36a2eb', '#ffce56', '#4bc0c0', '#9966ff', '#ff9f40', '#c9cbcf'],
                borderWidth: 0
            },
            options: { plugins: { legend: { position: 'right', labels: AXIS_TICKS } } }
        });

        const dates = items.map((item) => parseBeerDate(item.date)).filter(Boolean);
        const months = sortedEntries(countBy(dates, (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`));
        drawChart('statActivityChart', {
            type: 'line',
            labels: labelsOf(months),
            dataset: {
                label: 'Kóstolások száma',
                data: valuesOf(months),
                borderColor: '#667eea',
                backgroundColor: verticalGradient('statActivityChart', 300, '102, 126, 234', 0.5),
                fill: true,
                tension: 0.4
            },
            options: { scales: { y: gridAxis(0.1, { beginAtZero: true }), x: plainAxis() }, plugins: LIGHT_LEGEND }
        });

        const dayCounts = Array(7).fill(0); // hétfőtől vasárnapig
        dates.forEach((date) => dayCounts[(date.getDay() + 6) % 7]++);
        drawChart('statDayChart', {
            type: 'bar',
            labels: ['Hét', 'Kedd', 'Szer', 'Csüt', 'Pén', 'Szom', 'Vas'],
            dataset: {
                label: 'Napok eloszlása',
                data: dayCounts,
                backgroundColor: 'rgba(255, 215, 0, 0.6)',
                borderRadius: 5
            },
            options: { scales: { y: { display: false }, x: plainAxis() }, plugins: HIDDEN_LEGEND }
        });

        const averageField = (field) => sumBy(items, (item) => toNumber(item[field])) / items.length;
        const radarValues = [
            averageField('look'),
            averageField('smell'),
            averageField('taste'),
            Math.min(averageAbv, 10),
            average
        ];
        drawChart('statRadarChart', {
            type: 'radar',
            labels: ['Külalak 👀', 'Illat 👃', 'Íz 👅', 'Alkohol 😵', 'Összhatás ⭐'],
            dataset: {
                label: 'Átlagos Értékeléseid',
                data: radarValues.map((value) => Number(value.toFixed(2))),
                backgroundColor: 'rgba(217, 70, 239, 0.2)',
                borderColor: '#d946ef',
                pointBackgroundColor: '#fff',
                pointRadius: 5,
                pointHoverRadius: 7
            },
            options: {
                scales: {
                    r: {
                        min: 0,
                        max: 10,
                        angleLines: { color: 'rgba(255,255,255,0.1)' },
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        pointLabels: { color: '#fff', font: { size: 14 } },
                        ticks: { ...AXIS_TICKS, backdropColor: 'transparent' }
                    }
                },
                plugins: { legend: { labels: { color: '#fff' } } }
            }
        });
    }

    // 1 egység = 10 g tiszta alkohol (1 dl = 100 ml, az alkohol sűrűsége 0,789 g/ml)
    const alcoholUnits = ({ totalDl, abv }) => (totalDl * abv * 0.789) / 10;

    function renderConsumptionStats() {
        const entries = currentConsEntries;
        $('statConsGlasses').textContent = sumBy(entries, (entry) => entry.qty);
        $('statConsDl').textContent = sumBy(entries, (entry) => entry.totalDl);
        $('statConsUnits').textContent = sumBy(entries, alcoholUnits).toFixed(1);

        ['statConsTopChart', 'statConsTrendChart', 'statConsScatterChart'].forEach(destroyChart);
        if (entries.length === 0) return;

        const beersById = new Map(currentUserBeers.map((beer) => [beer.id, beer]));
        const consumptions = Object.entries(currentConsMap);

        // Top 5 leggyakrabban ivott sör
        const glassesByBeer = {};
        consumptions.forEach(([beerId, { count }]) => {
            const name = beersById.get(beerId)?.beerName || beerId.split('-')[1] || 'Ismeretlen';
            glassesByBeer[name] = (glassesByBeer[name] || 0) + count;
        });
        const top5 = Object.entries(glassesByBeer)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5);
        if (top5.length > 0) {
            drawChart('statConsTopChart', {
                type: 'bar',
                labels: labelsOf(top5),
                dataset: {
                    label: 'Poharak száma',
                    data: valuesOf(top5),
                    backgroundColor: ['#00d4aa', '#36a2eb', '#ffce56', '#ff6384', '#9966ff'],
                    borderRadius: 8
                },
                options: {
                    indexAxis: 'y',
                    scales: { x: gridAxis(0.07, { beginAtZero: true }), y: plainAxis() },
                    plugins: HIDDEN_LEGEND
                }
            });
        }

        // Heti trend
        const dlByWeek = {};
        entries.forEach((entry) => {
            const date = parseBeerDate(entry.date);
            if (!date) return;
            const key = `${date.getFullYear()}-W${pad2(weekOfYear(date))}`;
            dlByWeek[key] = (dlByWeek[key] || 0) + entry.totalDl;
        });
        const weeks = sortedEntries(dlByWeek);
        if (weeks.length > 0) {
            drawChart('statConsTrendChart', {
                type: 'line',
                labels: labelsOf(weeks),
                dataset: {
                    label: 'dl / hét',
                    data: valuesOf(weeks),
                    borderColor: '#00d4aa',
                    backgroundColor: verticalGradient('statConsTrendChart', 250, '0, 212, 170', 0.4),
                    fill: true,
                    tension: 0.4,
                    pointRadius: 4,
                    pointBackgroundColor: '#00d4aa'
                },
                options: {
                    scales: { y: gridAxis(0.07, { beginAtZero: true }), x: plainAxis({ maxTicksLimit: 8 }) },
                    plugins: LIGHT_LEGEND
                }
            });
        }

        // Értékelés és fogyasztás összevetése
        const points = consumptions
            .filter(([beerId]) => beersById.has(beerId))
            .map(([beerId, { count }]) => {
                const beer = beersById.get(beerId);
                return { x: toNumber(beer.avg), y: count, label: beer.beerName };
            });
        if (points.length > 0) {
            const axisTitle = (text) => ({ display: true, text, color: '#aaa' });
            drawChart('statConsScatterChart', {
                type: 'scatter',
                dataset: {
                    label: 'Sörök',
                    data: points,
                    backgroundColor: 'rgba(255, 215, 0, 0.7)',
                    pointRadius: 8,
                    pointHoverRadius: 11
                },
                options: {
                    scales: {
                        x: gridAxis(0.07, { title: axisTitle('Értékelés átlag') }),
                        y: gridAxis(0.07, { title: axisTitle('Poharak száma'), beginAtZero: true })
                    },
                    plugins: {
                        ...HIDDEN_LEGEND,
                        tooltip: { callbacks: { label: ({ raw }) => `${raw.label}: ${raw.x} pont, ${raw.y}x` } }
                    }
                }
            });
        }
    }

    // ============================================================
    // ADMIN: SÖRLISTA, KERESŐ, STATISZTIKA
    // ============================================================

    const RATER_NAMES = { admin1: 'Gabz', admin2: 'Lajos' };
    const RATER_KEYS = { gabz: 'admin1', lajos: 'admin2' }; // fül neve → értékelő azonosítója
    const beersOfTab = (tab) =>
        RATER_KEYS[tab] ? beersData.filter((beer) => beer.ratedBy === RATER_KEYS[tab]) : beersData;

    function loadAdminData() {
        $('userCount').textContent = usersData.length;
        $('beerCount').textContent = beersData.length;
        applyAdminSearch();
        renderAdminCharts();
    }

    const liveSearchInput = $('liveSearchInput');
    const clearSearchBtn = $('clearSearch');
    const searchSuggestions = $('searchSuggestions');
    const searchResultsInfo = $('searchResultsInfo');
    let selectedSuggestionIndex = -1;

    function applyAdminSearch() {
        const searchTerm = liveSearchInput.value.trim();
        const term = searchTerm.toLowerCase();
        clearSearchBtn.style.display = term ? 'flex' : 'none';

        filteredBeers = beersData;
        if (term) {
            const nameMatches = (beer) => matchesTerm(beer, ['beerName'], term);
            filteredBeers = beersData
                .filter((beer) => matchesTerm(beer, ['beerName', 'type', 'location', 'ratedBy'], term))
                .sort((a, b) => nameMatches(b) - nameMatches(a)); // név szerinti találat előre
        }

        renderBeerTable(searchTerm);
        updateIndexedAverage();

        const total = beersData.length;
        const found = filteredBeers.length;
        if (!term) searchResultsInfo.textContent = `${total} sör összesen`;
        else if (!found) searchResultsInfo.textContent = `Nincs találat "${searchTerm}" keresésre`;
        else searchResultsInfo.textContent = `${found} találat ${total} sörből`;
        searchResultsInfo.style.color = !term ? '' : found ? '#3498db' : '#e74c3c';
    }

    function renderBeerTable(searchTerm) {
        const emptyText = searchTerm
            ? `Nincs a "${escapeHtml(searchTerm)}" keresésnek megfelelő sör.`
            : 'Nincsenek sörök az adatbázisban.';
        $('beerTableBody').innerHTML =
            filteredBeers
                .map(
                    (beer) => `
                <tr>
                    <td>${formatDate(beer.date, 'N/A')}</td>
                    <td>${escapeHtml(beer.beerName)}</td>
                    <td>${escapeHtml(beer.location)}</td>
                    <td>${escapeHtml(beer.beerPercentage || 0)}%</td>
                    <td>${escapeHtml(beer.look || 0)}</td>
                    <td>${escapeHtml(beer.smell || 0)}</td>
                    <td>${escapeHtml(beer.taste || 0)}</td>
                    <td>${escapeHtml(beer.totalScore || 0)}</td>
                    <td class="average-cell">${toNumber(beer.avg).toFixed(2)}</td>
                    <td>${escapeHtml(RATER_NAMES[beer.ratedBy] || beer.ratedBy)}</td>
                </tr>`
                )
                .join('') || `<tr><td colspan="10" class="no-results">${emptyText}</td></tr>`;
    }

    function updateIndexedAverage() {
        const rated = (filteredBeers.length ? filteredBeers : beersData).filter((beer) => toNumber(beer.avg) > 0);
        const average = averageOf(rated);
        const avgElement = $('indexedAverage');
        avgElement.textContent = rated.length ? average.toFixed(2) : 0;
        const [, color] = [
            [4, '#27ae60'],
            [3, '#f39c12'],
            [2, '#e67e22'],
            [0, '#e74c3c']
        ].find(([min]) => average >= min);
        avgElement.style.color = color;
    }

    const ADMIN_SUGGESTION_TYPES = [
        ['beerName', '🍺', 'Sör név'],
        ['type', '🏷️', 'Típus'],
        ['location', '📍', 'Hely'],
        ['ratedBy', '👤', 'Értékelő']
    ];

    function showSearchSuggestions() {
        const searchTerm = liveSearchInput.value.trim();
        const term = searchTerm.toLowerCase();
        const suggestions = new Map();
        if (term) {
            beersData.forEach((beer) => {
                ADMIN_SUGGESTION_TYPES.forEach(([field, icon, typeLabel]) => {
                    const text = beer[field];
                    if (!suggestions.has(text) && matchesTerm(beer, [field], term)) {
                        suggestions.set(text, { text, icon, typeLabel });
                    }
                });
            });
        }
        if (suggestions.size === 0) return hideSearchSuggestions();

        searchSuggestions.innerHTML = [...suggestions.values()]
            .slice(0, 6)
            .map((suggestion, i) => suggestionHtml(suggestion, searchTerm, i === selectedSuggestionIndex))
            .join('');
        searchSuggestions.style.display = 'block';
    }

    function hideSearchSuggestions() {
        searchSuggestions.style.display = 'none';
        selectedSuggestionIndex = -1;
    }

    function setAdminSearch(text) {
        liveSearchInput.value = text;
        applyAdminSearch();
        hideSearchSuggestions();
        liveSearchInput.focus();
    }

    function initAdminSearch() {
        liveSearchInput.addEventListener('input', () => {
            applyAdminSearch();
            showSearchSuggestions();
        });
        liveSearchInput.addEventListener('focus', showSearchSuggestions);
        liveSearchInput.addEventListener('blur', () => setTimeout(hideSearchSuggestions, 150));
        clearSearchBtn.addEventListener('click', () => setAdminSearch(''));
        searchSuggestions.addEventListener('mousedown', (e) => {
            const item = e.target.closest('.suggestion-item');
            if (!item) return;
            e.preventDefault();
            setAdminSearch(item.dataset.text);
        });
        liveSearchInput.addEventListener('keydown', (e) => {
            const items = [...searchSuggestions.querySelectorAll('.suggestion-item')];
            if (e.key === 'Escape') {
                hideSearchSuggestions();
                liveSearchInput.blur();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const selected = items[selectedSuggestionIndex];
                if (selected) setAdminSearch(selected.dataset.text);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                selectedSuggestionIndex = Math.max(-1, Math.min(selectedSuggestionIndex + step, items.length - 1));
                items.forEach((item, i) => item.classList.toggle('selected', i === selectedSuggestionIndex));
            }
        });
    }

    // --- Admin statisztikák (Közös / Gabz / Lajos) ---
    const ADMIN_TAB_LABELS = { common: 'Közös', gabz: 'Gabz', lajos: 'Lajos' };

    function renderAdminCharts() {
        Object.entries(ADMIN_TAB_LABELS).forEach(([tab, label]) => {
            const beers = beersOfTab(tab);
            renderAdminKpis(tab, beers);
            renderTypeChart(`${tab}-type-chart`, `Sörök típus szerint (${label})`, beers);
            renderScoreDistributionChart(`${tab}-score-dist-chart`, `Pontszámok eloszlása (${label})`, beers);
        });
        renderMonthlyAverageChart('common-monthly-avg-chart', 'Havi átlagpontszám alakulása (Közös)', beersData);
    }

    function renderAdminKpis(tab, beers) {
        if (beers.length === 0) return;
        const score = (beer) => toNumber(beer.totalScore);
        const best = maxBy(beers, score);
        $(`${tab}-best-beer`).textContent = `${best.beerName} (${best.totalScore} pont)`;
        $(`${tab}-fav-type`).textContent = rankedCounts(beers, (beer) => beer.type)[0][0];
        if (tab === 'common') {
            $('common-fav-location').textContent = rankedCounts(beers, (beer) => beer.location)[0][0];
        } else {
            $(`${tab}-avg-score`).textContent = `${(sumBy(beers, score) / beers.length).toFixed(2)} pont`;
        }
    }

    const chartTitle = (text) => ({ title: { display: true, text, font: { size: 16 } } });

    function renderTypeChart(canvasId, title, beers) {
        const types = countBy(beers, (beer) => beer.type || 'Ismeretlen');
        drawChart(canvasId, {
            type: 'doughnut',
            labels: Object.keys(types),
            dataset: {
                label: 'Sörök száma',
                data: Object.values(types),
                backgroundColor: ['#667eea', '#764ba2', '#f093fb', '#f5576c', '#f39c12', '#27ae60', '#3498db'],
                borderColor: '#fff',
                borderWidth: 2
            },
            options: { plugins: chartTitle(title) }
        });
    }

    function renderScoreDistributionChart(canvasId, title, beers) {
        const scores = Object.entries(countBy(beers, (beer) => beer.totalScore || 0)).sort((a, b) => a[0] - b[0]);
        drawChart(canvasId, {
            type: 'bar',
            labels: labelsOf(scores),
            dataset: {
                label: 'Értékelések száma',
                data: valuesOf(scores),
                backgroundColor: 'rgba(118, 75, 162, 0.7)',
                borderColor: 'rgba(118, 75, 162, 1)',
                borderWidth: 1
            },
            options: { scales: { y: { beginAtZero: true } }, plugins: chartTitle(title) }
        });
    }

    function renderMonthlyAverageChart(canvasId, title, beers) {
        const scoresByMonth = {};
        beers.forEach((beer) => {
            const date = parseBeerDate(beer.date);
            if (!date) return;
            const month = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
            (scoresByMonth[month] ||= []).push(toNumber(beer.totalScore));
        });
        const months = sortedEntries(scoresByMonth);
        drawChart(canvasId, {
            type: 'line',
            labels: labelsOf(months).map((month) =>
                new Date(`${month}-02`).toLocaleString('hu-HU', { year: 'numeric', month: 'short' })
            ),
            dataset: {
                label: 'Átlagpontszám',
                data: valuesOf(months).map((scores) => sumBy(scores, (score) => score) / scores.length),
                fill: true,
                backgroundColor: 'rgba(102, 126, 234, 0.2)',
                borderColor: 'rgba(102, 126, 234, 1)',
                tension: 0.1
            },
            options: { plugins: chartTitle(title) }
        });
    }

    function initAdminStatTabs() {
        const container = $('statTabButtons');
        container.addEventListener('click', (e) => {
            const button = e.target.closest('.stat-tab-btn');
            if (!button) return;
            container.querySelectorAll('.stat-tab-btn').forEach((b) => b.classList.toggle('active', b === button));
            document.querySelectorAll('.stat-pane').forEach((pane) => {
                pane.classList.toggle('active', pane.id === `${button.dataset.tab}-stats`);
            });
        });
    }

    // ============================================================
    // VISSZATEKINTŐ (RECAP) – közös a felhasználói és az admin oldalon
    // ============================================================

    const RECAP_PERIODS = {
        weekly: { name: 'Heti', goBack: (date) => date.setDate(date.getDate() - 7) },
        monthly: { name: 'Havi', goBack: (date) => date.setMonth(date.getMonth() - 1) },
        quarterly: { name: 'Negyedéves', goBack: (date) => date.setMonth(date.getMonth() - 3) },
        yearly: { name: 'Éves', goBack: (date) => date.setFullYear(date.getFullYear() - 1) }
    };
    const RECAP_SCOPES = {
        beer: { label: 'SÖR VISSZATEKINTŐ', emptyText: 'Még nem értékeltél söröket. 🍺' },
        drink: { label: 'ITAL VISSZATEKINTŐ', emptyText: 'Még nem értékeltél italokat. 🍹' },
        all: { label: 'SÖR + ITAL VISSZATEKINTŐ', emptyText: 'Még nincs egyetlen értékelésed sem. 🍻' }
    };

    let currentRecapScope = 'beer';
    let currentAdminRecapView = 'common';
    let lastRecap = null; // { beers, title } – a story mód ebből dolgozik

    function filterByPeriod(items, period) {
        const now = new Date();
        const start = new Date();
        RECAP_PERIODS[period].goBack(start);
        return items.filter((item) => {
            const date = parseBeerDate(item.date);
            return date && date >= start && date <= now;
        });
    }

    // Spinner, majd (rövid késleltetéssel) a kész visszatekintő vagy a magyarázó szöveg
    function generateRecap(container, { items, period, title, scopeLabel, noItemsText, noActivityText, onDone }) {
        const showText = (text) => (container.innerHTML = `<p class="recap-no-results">${text}</p>`);
        container.innerHTML = '<div class="recap-spinner"></div>';
        setTimeout(() => {
            try {
                const filtered = filterByPeriod(items, period);
                if (noItemsText && items.length === 0) showText(noItemsText);
                else if (filtered.length === 0) showText(noActivityText);
                else renderRecapDashboard(filtered, container, title, scopeLabel);
            } catch (error) {
                console.error('Hiba a visszatekintő készítésekor:', error);
                showText('Hiba történt. :(');
            } finally {
                onDone?.();
            }
        }, 500);
    }

    const activateButton = (container, selector, button) =>
        container.querySelectorAll(selector).forEach((b) => b.classList.toggle('active', b === button));

    function initUserRecap() {
        const controls = $('recapControls');
        const scopes = $('recapScope');

        controls.addEventListener('click', (e) => {
            const button = e.target.closest('.recap-btn');
            if (!button) return;
            activateButton(controls, '.recap-btn', button);
            const { period } = button.dataset;
            const scope = RECAP_SCOPES[currentRecapScope];
            generateRecap($('recapResultsContainer'), {
                items: getScopedItems(currentRecapScope),
                period,
                title: RECAP_PERIODS[period].name,
                scopeLabel: scope.label,
                noItemsText: scope.emptyText,
                noActivityText: 'Ebben az időszakban nem volt aktivitás.'
            });
        });

        // Sör / Ital / Mind – újrarajzolja az aktív időszakot
        scopes.addEventListener('click', (e) => {
            const button = e.target.closest('.recap-scope-btn');
            if (!button) return;
            currentRecapScope = button.dataset.scope;
            activateButton(scopes, '.recap-scope-btn', button);
            controls.querySelector('.recap-btn.active')?.click();
        });
    }

    function initAdminRecap() {
        const tabs = $('adminRecapTabButtons');
        const results = $('adminRecapResultsContainer');

        tabs.addEventListener('click', (e) => {
            const button = e.target.closest('.stat-tab-btn');
            if (!button) return;
            currentAdminRecapView = button.dataset.tab;
            activateButton(tabs, '.stat-tab-btn', button);
            results.innerHTML = '<p class="recap-placeholder">Válassz egy időszakot a kezdéshez.</p>';
        });

        $('adminRecapControls').addEventListener('click', (e) => {
            const button = e.target.closest('.recap-btn');
            if (!button) return;
            const { period } = button.dataset;
            button.classList.add('loading');
            generateRecap(results, {
                items: beersOfTab(currentAdminRecapView),
                period,
                title: `${ADMIN_TAB_LABELS[currentAdminRecapView]} - ${RECAP_PERIODS[period].name}`,
                noActivityText: 'Nincs adat erre az időszakra.',
                onDone: () => button.classList.remove('loading')
            });
        });
    }

    // Sörnél a "type" a stílus (pl. IPA), italnál a "category" (a "type" ott csak alkoholos / nem alkoholos)
    function recapItemStyle(item) {
        const isDrink = !item.beerName && (item.drinkName != null || item.category != null);
        const style = isDrink ? item.category || item.type : item.type || item.category;
        return String(style || '').trim() || 'Egyéb';
    }

    // Péntektől vasárnapig számít hétvégének
    const isWeekend = (date) => [0, 5, 6].includes(date.getDay());

    // --- Adatmotor: minden mutató kiszámítása a nyers tételekből ---

    // Csoportosítás név szerint: darabszám, átlagpont, részarány
    function aggregateBy(items, field) {
        const groups = {};
        items.forEach((item) => {
            const group = (groups[item[field]] ||= { name: item[field], count: 0, total: 0 });
            group.count++;
            group.total += item.avg;
        });
        return Object.values(groups)
            .map(({ name, count, total }) => ({ name, count, avg: total / count, pct: (count / items.length) * 100 }))
            .sort((a, b) => b.count - a.count);
    }

    const dayKey = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    const MONTH_NAMES = ['jan', 'feb', 'már', 'ápr', 'máj', 'jún', 'júl', 'aug', 'sze', 'okt', 'nov', 'dec'];

    // Az idővonal felbontása (nap / hét / hónap) az időszak hosszától függ
    const TIMELINE_STEPS = {
        day: (d) => [dayKey(d), `${d.getMonth() + 1}.${d.getDate()}`],
        week: (d) => [`${d.getFullYear()}-W${pad2(weekOfYear(d))}`, `${weekOfYear(d)}. hét`],
        month: (d) => [
            `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
            `${MONTH_NAMES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`
        ]
    };

    function buildTimeline(dates, spanDays) {
        const describe = TIMELINE_STEPS[spanDays <= 31 ? 'day' : spanDays <= 130 ? 'week' : 'month'];
        const steps = {};
        dates.forEach((date) => {
            const [key, label] = describe(date);
            (steps[key] ||= { key, label, count: 0 }).count++;
        });
        return Object.values(steps).sort((a, b) => (a.key < b.key ? -1 : 1));
    }

    function longestDayStreak(sortedDayKeys) {
        let longest = 0;
        let current = 0;
        let previous = null;
        sortedDayKeys.forEach((key) => {
            const day = Date.parse(`${key}T00:00:00Z`) / 86400000;
            current = previous !== null && day - previous === 1 ? current + 1 : 1;
            longest = Math.max(longest, current);
            previous = day;
        });
        return longest;
    }

    function buildInsights({
        avgScore,
        count,
        weekend,
        weekday,
        avgHour,
        hasDates,
        topTypes,
        longestStreak,
        strongest
    }) {
        const insights = [];
        const add = (icon, text) => insights.push({ icon, text });

        if (avgScore >= 8) add('🧐', 'Igazi ínyenc — magas az átlagpontod.');
        else if (avgScore > 0 && avgScore <= 4 && count >= 3) add('🧪', 'Szigorú kritikus vagy.');

        if (weekend > weekday) add('🎉', 'Hétvégi harcos.');
        else if (weekday > weekend) add('👔', 'A hétköznapok sem állítanak meg.');

        if (hasDates) {
            if (avgHour >= 22 || avgHour < 4) add('🦉', 'Éjszakai bagoly.');
            else if (avgHour < 12) add('🍳', 'Reggeli korhely.');
            else if (avgHour >= 18) add('🌙', 'Esti ínyenc.');
        }

        if (topTypes.length >= 5) add('🌍', `Felfedező — ${topTypes.length} különböző stílus.`);
        else if (topTypes[0]?.pct >= 60) add('❤️', `Hűséges: ${topTypes[0].name} a kedvenc stílusod.`);

        if (longestStreak >= 3) add('🔥', `${longestStreak} napos sorozat!`);
        if (strongest?.abv >= 8) add('🥊', `Nem félsz az erőstől (${Math.round(strongest.abv * 10) / 10}%).`);
        return insights;
    }

    function buildRecapData(beers) {
        const items = beers.map((beer) => ({
            name: itemName(beer) || 'Ismeretlen',
            type: recapItemStyle(beer),
            location: beer.location || 'Ismeretlen',
            abv: itemAbv(beer),
            look: toNumber(beer.look),
            smell: toNumber(beer.smell),
            taste: toNumber(beer.taste),
            total: toNumber(beer.totalScore),
            avg: toNumber(beer.avg),
            ratedBy: beer.ratedBy || null,
            date: parseBeerDate(beer.date)
        }));
        const count = items.length;
        const average = (list, field) => (list.length ? sumBy(list, (item) => item[field]) / list.length : 0);

        const byAvg = [...items].sort((a, b) => b.avg - a.avg || b.total - a.total);
        const byAbv = items.filter((item) => item.abv > 0).sort((a, b) => b.abv - a.abv);
        const topTypes = aggregateBy(items, 'type');
        const topLocations = aggregateBy(items, 'location');

        const scoreBins = Array(10).fill(0); // 1–10 pont
        items.forEach((item) => scoreBins[Math.max(1, Math.min(10, Math.round(item.avg))) - 1]++);

        const dates = items
            .map((item) => item.date)
            .filter(Boolean)
            .sort((a, b) => a - b);
        const firstDate = dates[0] || null;
        const lastDate = dates[dates.length - 1] || null;
        const dow = Array(7).fill(0); // hétfőtől
        const hours = Array(24).fill(0);
        dates.forEach((date) => {
            dow[(date.getDay() + 6) % 7]++;
            hours[date.getHours()]++;
        });
        const weekend = dates.filter(isWeekend).length;
        const weekday = dates.length - weekend;
        const avgHour = dates.length ? Math.round(sumBy(dates, (date) => date.getHours()) / dates.length) : 18;

        const itemsPerDay = countBy(dates, dayKey);
        const activeDayKeys = Object.keys(itemsPerDay).sort();
        const biggestDayKey = maxBy(activeDayKeys, (key) => itemsPerDay[key]);
        const longestStreak = longestDayStreak(activeDayKeys);
        const avgScore = average(items, 'avg');

        return {
            count,
            avgScore,
            avgAbv: average(byAbv, 'abv'),
            estLiters: count * 0.5,
            uniqueTypes: topTypes.length,
            uniqueLocations: topLocations.length,
            activeDays: activeDayKeys.length,
            longestStreak,
            topBeers: byAvg.slice(0, 8),
            topTypes,
            topLocations,
            scoreBins,
            dow,
            hours,
            timeline: buildTimeline(dates, dates.length ? Math.round((lastDate - firstDate) / 86400000) : 0),
            sensory: { look: average(items, 'look'), smell: average(items, 'smell'), taste: average(items, 'taste') },
            records: {
                best: byAvg[0],
                worst: byAvg[count - 1],
                strongest: byAbv[0],
                weakest: byAbv[byAbv.length - 1],
                bestLook: maxBy(items, (item) => item.look),
                bestTaste: maxBy(items, (item) => item.taste),
                biggestDay: biggestDayKey && { date: biggestDayKey, count: itemsPerDay[biggestDayKey] }
            },
            raters: countBy(
                items.filter((item) => item.ratedBy),
                (item) => item.ratedBy
            ),
            insights: buildInsights({
                avgScore,
                count,
                weekend,
                weekday,
                avgHour,
                hasDates: dates.length > 0,
                topTypes,
                longestStreak,
                strongest: byAbv[0]
            }),
            firstDate,
            lastDate
        };
    }

    // --- Dashboard kirajzolása ---
    function renderRecapDashboard(beers, container, periodName, scopeLabel) {
        // A lecserélt vásznakhoz tartozó régi grafikonok megszüntetése
        Object.keys(RECAP_CHARTS).forEach(destroyChart);

        const R = buildRecapData(beers);
        lastRecap = { beers, title: periodName };

        const f1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
        const f2 = (n) => (Math.round(n * 100) / 100).toFixed(2);
        const formatDay = (date) => `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
        const rangeTxt = R.firstDate ? `${formatDay(R.firstDate)} – ${formatDay(R.lastDate)}` : '';

        const kpi = (ico, val, lbl) =>
            `<div class="sfm-kpi"><div class="sfm-kpi-ico">${ico}</div><div class="sfm-kpi-val sfm-num">${val}</div><div class="sfm-kpi-lbl">${lbl}</div></div>`;
        const empty = '<p class="sfm-empty">Nincs adat.</p>';
        const medal = ['🥇', '🥈', '🥉'];

        const topBeersHtml = R.topBeers
            .map(
                (b, i) => `
        <div class="sfm-item">
            <div class="sfm-rank">${i < 3 ? medal[i] : i + 1}</div>
            <div class="sfm-item-main">
                <div class="sfm-item-name">${escapeHtml(b.name)}</div>
                <div class="sfm-item-meta">
                    <span class="sfm-chip">${escapeHtml(b.type)}</span>
                    ${b.abv > 0 ? `<span class="sfm-chip ghost">${f1(b.abv)}%</span>` : ''}
                    <span class="sfm-item-loc">📍 ${escapeHtml(b.location)}</span>
                </div>
            </div>
            <div class="sfm-score">${f1(b.avg)}<span>/10</span></div>
        </div>`
            )
            .join('');

        const maxTypeCount = R.topTypes.length ? R.topTypes[0].count : 1;
        const typesHtml = R.topTypes
            .slice(0, 8)
            .map(
                (t) => `
        <div class="sfm-genre">
            <div class="sfm-genre-top"><span class="sfm-genre-name">${escapeHtml(t.name)}</span><span class="sfm-genre-val">${t.count} db · ⌀ ${f1(t.avg)}</span></div>
            <div class="sfm-bar"><div class="sfm-bar-fill" style="width:${(t.count / maxTypeCount) * 100}%"></div></div>
        </div>`
            )
            .join('');

        const locHtml = R.topLocations
            .slice(0, 6)
            .map(
                (l, i) => `
        <div class="sfm-item compact">
            <div class="sfm-rank small">${i + 1}</div>
            <div class="sfm-item-main"><div class="sfm-item-name">${escapeHtml(l.name)}</div><div class="sfm-item-meta"><span class="sfm-item-loc">⌀ ${f1(l.avg)} pont</span></div></div>
            <div class="sfm-count">${l.count}<span>db</span></div>
        </div>`
            )
            .join('');

        const rec = R.records;
        const recCard = (ico, lbl, item, valTxt) =>
            item
                ? `
        <div class="sfm-record">
            <div class="sfm-record-ico">${ico}</div>
            <div class="sfm-record-body"><div class="sfm-record-lbl">${lbl}</div><div class="sfm-record-name">${escapeHtml(item.name)}</div></div>
            <div class="sfm-record-val">${valTxt}</div>
        </div>`
                : '';
        const recordsHtml = [
            recCard('👑', 'Legjobb', rec.best, f1(rec.best.avg)),
            recCard('💀', 'Leggyengébb', rec.worst, f1(rec.worst.avg)),
            recCard('🥊', 'Legerősebb', rec.strongest, rec.strongest && `${f1(rec.strongest.abv)}%`),
            recCard('🪶', 'Leglágyabb', rec.weakest, rec.weakest && `${f1(rec.weakest.abv)}%`),
            recCard('👀', 'Legszebb', rec.bestLook, f1(rec.bestLook.look)),
            recCard('👅', 'Legízletesebb', rec.bestTaste, f1(rec.bestTaste.taste))
        ].join('');
        let bigDayHtml = '';
        if (rec.biggestDay) {
            const [, month, day] = rec.biggestDay.date.split('-').map(Number);
            bigDayHtml = `<div class="sfm-record wide"><div class="sfm-record-ico">📆</div><div class="sfm-record-body"><div class="sfm-record-lbl">Legaktívabb nap</div><div class="sfm-record-name">${month}.${day}</div></div><div class="sfm-record-val">${rec.biggestDay.count} db</div></div>`;
        }

        const raterEntries = Object.entries(R.raters);
        const ratersHtml =
            raterEntries.length > 1
                ? `<div class="sfm-section"><div class="sfm-section-head"><h4>👥 Ki értékelte?</h4></div><div class="sfm-raters">${raterEntries.map(([rater, count]) => `<div class="sfm-rater"><span class="sfm-rater-name">${escapeHtml(RATER_NAMES[rater] || rater)}</span><span class="sfm-rater-count">${count} db</span></div>`).join('')}</div></div>`
                : '';

        const insightsHtml = R.insights.length
            ? `<div class="sfm-section"><div class="sfm-section-head"><h4>✨ Rólad árulkodik</h4></div><div class="sfm-insights">${R.insights.map((i) => `<div class="sfm-insight"><span>${i.icon}</span>${escapeHtml(i.text)}</div>`).join('')}</div></div>`
            : '';

        const top = R.topBeers[0],
            topType = R.topTypes[0],
            topLoc = R.topLocations[0];
        const shareCardHtml = `
        <div class="sfm-share-card" id="recapShareCard">
            <div class="sfm-share-head">
                <div class="sfm-share-brand">🍺 Sör Visszatekintő</div>
                <div class="sfm-share-period">${escapeHtml(periodName)}${rangeTxt ? ` · ${rangeTxt}` : ''}</div>
            </div>
            <div class="sfm-share-big">
                <div><div class="sfm-share-num">${R.count}</div><div class="sfm-share-lbl">kóstolás</div></div>
                <div><div class="sfm-share-num">${f2(R.avgScore)}</div><div class="sfm-share-lbl">átlagpont</div></div>
                <div><div class="sfm-share-num">${f1(R.estLiters)}L</div><div class="sfm-share-lbl">becsült</div></div>
            </div>
            <div class="sfm-share-rows">
                ${top ? `<div class="sfm-share-row"><span>👑 Kedvenc</span><b>${escapeHtml(top.name)} · ${f1(top.avg)}</b></div>` : ''}
                ${topType ? `<div class="sfm-share-row"><span>🧬 Top stílus</span><b>${escapeHtml(topType.name)}</b></div>` : ''}
                ${topLoc ? `<div class="sfm-share-row"><span>📍 Törzshely</span><b>${escapeHtml(topLoc.name)}</b></div>` : ''}
                ${rec.strongest ? `<div class="sfm-share-row"><span>🥊 Legerősebb</span><b>${f1(rec.strongest.abv)}%</b></div>` : ''}
            </div>
            <div class="sfm-share-foot">${R.uniqueTypes} stílus · ${R.uniqueLocations} helyszín · ${R.activeDays} aktív nap</div>
        </div>`;

        container.innerHTML = `
    <div class="sfm-recap" id="sfmRecap">
        <div class="sfm-hero">
            <div class="sfm-hero-left">
                <div class="sfm-hero-eyebrow">${escapeHtml(scopeLabel || 'SÖR VISSZATEKINTŐ')}</div>
                <h2 class="sfm-hero-title">${escapeHtml(periodName)}</h2>
                ${rangeTxt ? `<div class="sfm-hero-sub">${rangeTxt}</div>` : ''}
            </div>
            <div class="sfm-hero-badge"><span class="sfm-hero-num sfm-num">${R.count}</span><span class="sfm-hero-num-lbl">tétel</span></div>
        </div>

        <div class="sfm-actions">
            <button class="sfm-btn primary" type="button" onclick="openRecapStory()">📲 Story mód</button>
            <button class="sfm-btn" type="button" onclick="downloadRecapCard()">📥 Kép mentése</button>
        </div>

        <div class="sfm-kpis">
            ${kpi('🍺', R.count, 'Kóstolás')}
            ${kpi('⭐', f2(R.avgScore), 'Átlagpont')}
            ${kpi('🌊', f1(R.estLiters) + ' L', 'Becsült mennyiség')}
            ${kpi('🧬', R.uniqueTypes, 'Stílus')}
            ${kpi('📍', R.uniqueLocations, 'Helyszín')}
            ${kpi('🥃', f1(R.avgAbv) + '%', 'Átlag alkohol')}
            ${kpi('📅', R.activeDays, 'Aktív nap')}
            ${kpi('🔥', R.longestStreak, 'Sorozat')}
        </div>

        <div class="sfm-grid-2">
            <div class="sfm-section">
                <div class="sfm-section-head"><h4>🏆 Legjobb tételeid</h4><span class="sfm-section-sub">pont szerint</span></div>
                <div class="sfm-list">${topBeersHtml || empty}</div>
            </div>
            <div class="sfm-section">
                <div class="sfm-section-head"><h4>🧬 Stílusok</h4><span class="sfm-section-sub">top ${Math.min(R.topTypes.length, 8)}</span></div>
                <div class="sfm-genres">${typesHtml || empty}</div>
            </div>
        </div>

        <div class="sfm-grid-2">
            <div class="sfm-section">
                <div class="sfm-section-head"><h4>📍 Törzshelyeid</h4></div>
                <div class="sfm-list">${locHtml || empty}</div>
            </div>
            <div class="sfm-section">
                <div class="sfm-section-head"><h4>🎖️ Rekordok</h4></div>
                <div class="sfm-records">${recordsHtml + bigDayHtml || empty}</div>
            </div>
        </div>

        ${ratersHtml}

        <div class="sfm-section">
            <div class="sfm-section-head"><h4>📈 Részletes grafikonok</h4></div>
            <div class="sfm-charts">
                <div class="sfm-chart-card wide"><div class="sfm-chart-title">Aktivitás az időszakban</div><div class="sfm-canvas-wrap"><canvas id="recapChartTimeline"></canvas></div></div>
                <div class="sfm-chart-card"><div class="sfm-chart-title">Pontszám-eloszlás</div><div class="sfm-canvas-wrap"><canvas id="recapChartScores"></canvas></div></div>
                <div class="sfm-chart-card"><div class="sfm-chart-title">Stílus-megoszlás</div><div class="sfm-canvas-wrap"><canvas id="recapChartTypes"></canvas></div></div>
                <div class="sfm-chart-card"><div class="sfm-chart-title">Mely napokon?</div><div class="sfm-canvas-wrap"><canvas id="recapChartDow"></canvas></div></div>
                <div class="sfm-chart-card"><div class="sfm-chart-title">Mely órákban?</div><div class="sfm-canvas-wrap"><canvas id="recapChartHours"></canvas></div></div>
                <div class="sfm-chart-card"><div class="sfm-chart-title">Érzékszervi profil</div><div class="sfm-canvas-wrap"><canvas id="recapChartSensory"></canvas></div></div>
            </div>
        </div>

        ${insightsHtml}

        ${shareCardHtml}
    </div>`;

        setupRecapReveal(container, R);
    }

    // --- Grafikonok (csak akkor épülnek fel, amikor a felhasználó odagörget) ---
    function recapChartTheme() {
        const css = getComputedStyle(document.documentElement);
        const readVar = (name) => css.getPropertyValue(name).trim();
        return {
            accent: readVar('--accent-color') || readVar('--accent') || '#8a73ff',
            gold: readVar('--gold') || '#fcd34d'
        };
    }

    function hexToRgba(color, alpha) {
        if (!color.startsWith('#')) return color;
        let hex = color.slice(1);
        if (hex.length === 3) hex = [...hex].map((char) => char + char).join('');
        const n = parseInt(hex, 16);
        return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
    }

    const RECAP_TICK = '#b9b9cc';
    const RECAP_GRID = 'rgba(255,255,255,0.08)';
    const RECAP_PALETTE = ['#8a73ff', '#22d3ee', '#f472b6', '#fcd34d', '#34d399', '#fb923c', '#60a5fa', '#f87171'];
    const RECAP_AXIS_OPTIONS = {
        animation: { duration: 1100, easing: 'easeOutQuart' },
        plugins: HIDDEN_LEGEND,
        scales: {
            y: { beginAtZero: true, ticks: { color: RECAP_TICK, precision: 0 }, grid: { color: RECAP_GRID } },
            x: { ticks: { color: RECAP_TICK, maxRotation: 0, autoSkip: true }, grid: { display: false } }
        }
    };

    const recapBarChart = (labels, data, backgroundColor, borderRadius) => ({
        type: 'bar',
        labels,
        dataset: { data, backgroundColor, borderRadius },
        options: RECAP_AXIS_OPTIONS
    });

    const RECAP_CHARTS = {
        recapChartTimeline: ({ timeline }, { accent }) => ({
            type: 'line',
            labels: timeline.map((step) => step.label),
            dataset: {
                label: 'Kóstolások',
                data: timeline.map((step) => step.count),
                borderColor: accent,
                backgroundColor: ({ chart }) => {
                    const gradient = chart.ctx.createLinearGradient(0, 0, 0, 200);
                    gradient.addColorStop(0, hexToRgba(accent, 0.45));
                    gradient.addColorStop(1, hexToRgba(accent, 0));
                    return gradient;
                },
                fill: true,
                tension: 0.4,
                pointRadius: 3,
                pointBackgroundColor: accent
            },
            options: RECAP_AXIS_OPTIONS
        }),
        recapChartScores: ({ scoreBins }, { gold }) =>
            recapBarChart(
                scoreBins.map((_, i) => i + 1),
                scoreBins,
                scoreBins.map((_, i) => hexToRgba(gold, 0.32 + i * 0.06)),
                5
            ),
        recapChartTypes: ({ topTypes }) => {
            const types = topWithOthers(
                topTypes.map(({ name, count }) => [name, count]),
                7
            );
            return {
                type: 'doughnut',
                labels: labelsOf(types),
                dataset: { data: valuesOf(types), backgroundColor: RECAP_PALETTE, borderWidth: 0 },
                options: {
                    cutout: '60%',
                    animation: { animateRotate: true, animateScale: true, duration: 1100 },
                    plugins: {
                        legend: {
                            position: 'right',
                            labels: { color: RECAP_TICK, boxWidth: 12, padding: 8, font: { size: 11 } }
                        }
                    }
                }
            };
        },
        recapChartDow: ({ dow }, { accent }) =>
            recapBarChart(['Hét', 'Kedd', 'Sze', 'Csü', 'Pén', 'Szo', 'Vas'], dow, hexToRgba(accent, 0.6), 5),
        recapChartHours: ({ hours }) =>
            recapBarChart(
                hours.map((_, i) => i),
                hours,
                hexToRgba('#22d3ee', 0.55),
                3
            ),
        recapChartSensory: ({ sensory }, { accent }) => ({
            type: 'radar',
            labels: ['Külalak 👀', 'Illat 👃', 'Íz 👅'],
            dataset: {
                data: [sensory.look, sensory.smell, sensory.taste],
                backgroundColor: hexToRgba(accent, 0.2),
                borderColor: accent,
                pointBackgroundColor: '#fff',
                pointRadius: 4
            },
            options: {
                animation: { duration: 1100 },
                plugins: HIDDEN_LEGEND,
                scales: {
                    r: {
                        min: 0,
                        max: 10,
                        ticks: { stepSize: 2, color: RECAP_TICK, backdropColor: 'transparent' },
                        grid: { color: RECAP_GRID },
                        angleLines: { color: RECAP_GRID },
                        pointLabels: { color: RECAP_TICK, font: { size: 12 } }
                    }
                }
            }
        })
    };

    function buildRecapChart(canvasId, recap) {
        if (!$(canvasId) || charts[canvasId]) return;
        drawChart(canvasId, RECAP_CHARTS[canvasId](recap, recapChartTheme()));
    }

    // --- Görgetésre megjelenő kártyák, felpörgő számok ---
    const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let recapObserver = null;

    function setupRecapReveal(container, recap) {
        recapObserver?.disconnect();

        const targets = [
            ...container.querySelectorAll('.sfm-hero, .sfm-kpi, .sfm-section, .sfm-chart-card, .sfm-insight')
        ].filter((el) => !el.querySelector('.sfm-charts')); // a grafikonok kártyánként jelennek meg

        const reveal = (el) => {
            if (el.classList.contains('in')) return;
            el.classList.add('in');
            el.querySelectorAll('.sfm-num').forEach(countUp);
            const canvas = el.matches('.sfm-chart-card') && el.querySelector('canvas');
            if (canvas) buildRecapChart(canvas.id, recap);
        };

        if (prefersReducedMotion()) {
            targets.forEach(reveal);
            return;
        }

        targets.forEach((el) => el.classList.add('sfm-reveal'));
        container.querySelectorAll('.sfm-kpi').forEach((el, i) => (el.style.transitionDelay = `${i * 55}ms`));

        recapObserver = new IntersectionObserver(
            (entries, observer) => {
                entries.forEach(({ isIntersecting, target }) => {
                    if (!isIntersecting) return;
                    reveal(target);
                    observer.unobserve(target);
                });
            },
            { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
        );
        targets.forEach((el) => recapObserver.observe(el));

        // Biztonsági háló: ha az observer nem jelezne, 2,8 mp után minden megjelenik
        setTimeout(() => targets.filter((el) => el.isConnected).forEach(reveal), 2800);
    }

    // Szám felpörgetése 0-ról a végértékre ("7.25", "12 L", "5.3%")
    function countUp(el) {
        const finalText = el.textContent.trim();
        const match = finalText.match(/^(\d+(?:\.(\d+))?)(.*)$/);
        if (!match || prefersReducedMotion()) return;
        const [, number, decimals = '', suffix] = match;
        const startTime = performance.now();

        const step = (now) => {
            const progress = Math.min(1, Math.max(0, (now - startTime) / 900));
            const eased = 1 - (1 - progress) ** 3;
            el.textContent = progress < 1 ? (number * eased).toFixed(decimals.length) + suffix : finalText;
            if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    // --- Kép mentése (megosztókártya és story) ---
    async function saveElementAsImage(element, fileName, backgroundColor) {
        if (typeof html2canvas === 'undefined') return showError('A képmentő könyvtár nem töltött be.');
        try {
            const canvas = await html2canvas(element, { backgroundColor, scale: 2, useCORS: true });
            const link = document.createElement('a');
            link.download = fileName;
            link.href = canvas.toDataURL('image/png');
            link.click();
            showSuccess('Kép elmentve! 📸');
        } catch (error) {
            console.error(error);
            showError('Nem sikerült a kép mentése.');
        }
    }

    window.downloadRecapCard = () => saveElementAsImage($('recapShareCard'), 'sor-visszatekinto.png', null);

    window.downloadRecap = async function () {
        const story = $('storyContainer');
        // A kezelőgombok ne kerüljenek rá a képre
        const controls = story.querySelectorAll('.story-actions, .story-nav-left, .story-nav-right');
        controls.forEach((el) => (el.style.display = 'none'));
        await saveElementAsImage(story, `sor-recap-${new Date().getFullYear()}.png`, '#10002b');
        controls.forEach((el) => (el.style.display = ''));
    };

    // --- Story mód: 10 automatikusan lapozó dia ---
    const STORY_SLIDES = 10;
    let currentSlide = 0;
    let storyInterval = null;

    window.openRecapStory = function () {
        if (!lastRecap) return showError('Nincs adat a story módhoz.');
        closeRecapStory();
        const overlay = document.createElement('div');
        overlay.id = 'recapStoryOverlay';
        overlay.className = 'sfm-story-overlay';
        overlay.innerHTML = `
            <div class="sfm-story-stage">${storyHtml(calculateStoryStats(lastRecap.beers), lastRecap.title)}</div>
            <button type="button" class="sfm-story-close" onclick="closeRecapStory()">✕</button>`;
        document.body.appendChild(overlay);
        startStory(0);
    };

    window.closeRecapStory = function () {
        clearInterval(storyInterval);
        if (isFullscreen()) document.exitFullscreen?.();
        document.body.appendChild(beerCursor); // teljes képernyőn a story-ba került
        $('recapStoryOverlay')?.remove();
    };

    window.startStory = (index) => showSlide(index);
    window.nextSlide = () => showSlide(currentSlide + 1);
    window.prevSlide = () => showSlide(currentSlide - 1);

    function showSlide(index) {
        if (index < 0 || index >= STORY_SLIDES) return;
        currentSlide = index;
        document.querySelectorAll('.story-slide').forEach((slide, i) => slide.classList.toggle('active', i === index));

        let activeFill;
        document.querySelectorAll('.story-progress-bar').forEach((bar, i) => {
            bar.classList.toggle('active', i === index);
            bar.classList.toggle('completed', i < index);
            const fill = bar.querySelector('.story-progress-fill');
            fill.style.width = i < index ? '100%' : '0%';
            if (i === index) activeFill = fill;
        });

        // 4 másodperc diánként; az utolsó nem lapoz tovább
        clearInterval(storyInterval);
        let progress = 0;
        storyInterval = setInterval(() => {
            activeFill.style.width = `${++progress}%`;
            if (progress < 100) return;
            clearInterval(storyInterval);
            showSlide(index + 1);
        }, 40);
    }

    const isFullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);

    window.toggleFullscreen = function () {
        const story = $('storyContainer');
        if (isFullscreen()) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
        else (story.requestFullscreen || story.webkitRequestFullscreen)?.call(story);
    };

    // A kurzor csak akkor látszik teljes képernyőn, ha a kinagyított elemen belül van
    function handleFullscreenChange() {
        const button = document.querySelector('.story-fullscreen-btn');
        if (button) button.textContent = isFullscreen() ? '✕' : '⛶';
        ((isFullscreen() && $('storyContainer')) || document.body).appendChild(beerCursor);
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    function calculateStoryStats(beers) {
        const count = beers.length;
        const average = (field, digits) => (sumBy(beers, (beer) => toNumber(beer[field])) / count).toFixed(digits);
        const describe = (beer) => ({ name: itemName(beer), score: toNumber(beer.totalScore), abv: itemAbv(beer) });

        const byScore = [...beers].sort((a, b) => toNumber(b.totalScore) - toNumber(a.totalScore));
        const dates = beers.map((beer) => parseBeerDate(beer.date)).filter(Boolean);
        const weekend = dates.filter(isWeekend).length;
        const avgHour = dates.length ? Math.floor(sumBy(dates, (date) => date.getHours()) / dates.length) : 18;

        let timeLabel = 'Délutáni lazító 🌇';
        if (avgHour < 12) timeLabel = 'Reggeli korhely 🍳';
        else if (avgHour >= 22) timeLabel = 'Éjszakai bagoly 🦉';
        else if (avgHour >= 18) timeLabel = 'Esti ínyenc 🌙';

        return {
            count,
            avg: average('totalScore', 2),
            estLiters: (count * 0.5).toFixed(1),
            best: describe(byScore[0]),
            worst: describe(byScore[count - 1]),
            strongest: describe(maxBy(beers, itemAbv)),
            favType: rankedCounts(beers, recapItemStyle)[0][0],
            favPlace: rankedCounts(beers, (beer) => beer.location || 'Ismeretlen')[0][0],
            timing: { weekend, weekday: dates.length - weekend, avgHour, label: timeLabel },
            senses: { look: average('look', 1), smell: average('smell', 1), taste: average('taste', 1) }
        };
    }

    function storyHtml(data, periodName) {
        const { weekend, weekday } = data.timing;
        const dayPct = (days) => (weekend + weekday > 0 ? (days / (weekend + weekday)) * 100 : 50);
        const senseRow = (icon, value) => `
            <div class="sense-row">
                <span class="sense-icon">${icon}</span>
                <div class="sense-track"><div class="sense-fill" style="width: ${value * 10}%"></div></div>
                <span class="sense-val">${value}</span>
            </div>`;

        return `
<div class="recap-story-container" id="storyContainer">
    <button class="story-fullscreen-btn" onclick="toggleFullscreen()">⛶</button>

    <div class="story-progress-container">
        ${'<div class="story-progress-bar"><div class="story-progress-fill"></div></div>'.repeat(STORY_SLIDES)}
    </div>

    <div class="story-nav-left" onclick="prevSlide()"></div>
    <div class="story-nav-right" onclick="nextSlide()"></div>

    <div class="story-slide active bg-gradient-1" id="slide-0">
        <div class="slide-anim-pop">
            <h3 class="story-title">Itt a ${escapeHtml(periodName)}!</h3>
            <p class="story-text">Nézzük meg, mit műveltél...</p>
            <div style="font-size: 5rem; margin: 30px;">🎬</div>
        </div>
    </div>

    <div class="story-slide bg-gradient-2" id="slide-1">
        <div class="slide-anim-up">
            <h3 class="story-title">Nem voltál szomjas!</h3>
            <div class="story-big-number">${data.count}</div>
            <p class="story-text">tételt kóstoltál meg.</p>
            <br>
            <p class="story-highlight" style="font-size: 1rem; color: #aaa;">Ez kb. <b>${data.estLiters} liter</b> folyadék! 🌊</p>
        </div>
    </div>

    <div class="story-slide bg-gradient-3" id="slide-2">
        <div class="slide-anim-pop">
            <h3 class="story-title">A "Fejbevágó" 🥊</h3>
            <p class="story-text">A legerősebb tétel amit ittál:</p>
            <div style="font-size: 4rem; font-weight: 800; color: #e74c3c; margin: 20px 0;">
                ${data.strongest.abv}%
            </div>
            <p class="story-highlight">${escapeHtml(data.strongest.name)}</p>
        </div>
    </div>

    <div class="story-slide bg-gradient-4" id="slide-3">
        <div class="slide-anim-up">
            <h3 class="story-title">A Törzshelyed 📍</h3>
            <p class="story-text">Legtöbbször itt jártál:</p>
            <div class="fame-card" style="margin-top: 30px; transform: scale(1.2);">
                <div class="fame-user"><span class="fame-avatar">🏠</span></div>
                <div class="fame-name" style="font-size: 1.5rem;">${escapeHtml(data.favPlace)}</div>
            </div>
        </div>
    </div>

    <div class="story-slide bg-gradient-1" id="slide-4">
        <h3 class="story-title">Mikor ittál?</h3>
        <div class="story-vs-container">
            <div class="story-vs-side">
                <div class="vs-value">${weekday}</div>
                <div class="vs-bar" style="height: ${dayPct(weekday)}%; background: #3498db;"></div>
                <div class="vs-label">Hétköznap</div>
            </div>
            <div class="story-vs-side">
                <div class="vs-value">${weekend}</div>
                <div class="vs-bar" style="height: ${dayPct(weekend)}%; background: #e74c3c;"></div>
                <div class="vs-label">Hétvége</div>
            </div>
        </div>
        <p class="story-text slide-anim-up" style="margin-top: 20px;">
            ${weekend > weekday ? 'Igazi hétvégi harcos vagy! 🎉' : 'A munkanapok sem akadályoztak! 👔'}
        </p>
    </div>

    <div class="story-slide bg-gradient-2" id="slide-5">
        <div class="slide-anim-pop">
            <h3 class="story-title">Az órád szerint...</h3>
            <div class="time-display">
                ${data.timing.avgHour}:00
            </div>
            <p class="story-text">Ez az átlagos kóstolási időd.</p>
            <div class="story-highlight" style="font-size: 1.5rem; margin-top: 20px;">
                ${data.timing.label}
            </div>
        </div>
    </div>

    <div class="story-slide bg-gradient-4" id="slide-6">
        <h3 class="story-title">Ízvilág Elemzés 🧬</h3>
        <div class="sense-bar-container slide-anim-up">
            ${senseRow('👀', data.senses.look)}
            ${senseRow('👃', data.senses.smell)}
            ${senseRow('👅', data.senses.taste)}
        </div>
        <p class="story-text" style="font-size: 0.9rem; color: #aaa;">(Átlagos pontszámok 0-10)</p>
    </div>

    <div class="story-slide bg-gradient-3" id="slide-7">
        <div class="slide-anim-pop">
            <h3 class="story-title">Ezt nem szeretted... 🤢</h3>
            <div class="shame-card">
                <div class="shame-title">${escapeHtml(data.worst.name)}</div>
                <div class="shame-score">${data.worst.score}</div>
                <div style="color: #555; font-style: italic;">Pontszám</div>
            </div>
            <p class="story-text">Reméljük, azóta ittál jobbat!</p>
        </div>
    </div>

    <div class="story-slide bg-gradient-1" id="slide-8">
        <div class="slide-anim-pop">
            <h3 class="story-title" style="color: #ffd700;">👑 A Király 👑</h3>
            <p class="story-text">Ez vitte a prímet:</p>
            <div style="font-size: 5rem; margin: 10px 0;">🍺</div>
            <span class="story-highlight" style="font-size: 2rem; line-height: 1.2;">
                ${escapeHtml(data.best.name)}
            </span>
            <div class="recap-stat-value" style="color: #ffd700; margin-top: 15px;">
                ${data.best.score} ⭐
            </div>
        </div>
    </div>

    <div class="story-slide bg-gradient-2" id="slide-9" style="z-index: 30;"> 
        <h3 class="story-title">Összegzés</h3>
        
        <div class="story-summary-grid" id="captureTarget" style="padding: 15px; border: 1px solid rgba(255,255,255,0.2); border-radius: 15px;">
            <div class="summary-item">
                <span class="summary-label">Mennyiség</span>
                <span class="summary-value">${data.count} db</span>
            </div>
            <div class="summary-item">
                <span class="summary-label">Átlag</span>
                <span class="summary-value" style="color: #ffd700;">${data.avg}</span>
            </div>
            <div class="summary-item">
                <span class="summary-label">Top Hely</span>
                <span class="summary-value" style="font-size: 0.9rem;">${escapeHtml(data.favPlace)}</span>
            </div>
            <div class="summary-item">
                <span class="summary-label">Top Típus</span>
                <span class="summary-value" style="font-size: 0.9rem;">${escapeHtml(data.favType)}</span>
            </div>
            <div class="summary-item" style="grid-column: 1/-1; background: rgba(255,215,0,0.1); border: 1px solid #ffd700;">
                <span class="summary-label" style="color: #ffd700;">🏆 A Kedvenc</span>
                <span class="summary-value">${escapeHtml(data.best.name)}</span>
            </div>
        </div>
        
        <div class="story-actions">
            <button class="story-btn btn-restart" onclick="startStory(0)">Újra ⟳</button>
            <button class="story-btn btn-download" onclick="downloadRecap()">Kép Mentése 📥</button>
        </div>
    </div>
</div>
        `;
    }

    // ============================================================
    // LEBEGŐ (+) GOMB, SEGÍTSÉG, DOKUMENTUMOK
    // ============================================================

    const fabContainer = $('fabContainer');
    const closeFabMenu = () => fabContainer.classList.remove('active');

    $('fabMainBtn').addEventListener('click', () => fabContainer.classList.toggle('active'));
    document.addEventListener('click', (e) => {
        if (!fabContainer.contains(e.target)) closeFabMenu();
    });

    window.openSupportModal = function () {
        const userData = getUserData();
        $('supportName').value = userData?.name || '';
        $('supportEmail').value = userData?.email || '';
        $('supportEmailGroup').style.display = userData ? 'none' : 'block'; // belépve már ismerjük a címet
        closeFabMenu();
        openModal('supportModal');
    };
    window.closeSupportModal = function () {
        closeModal('supportModal');
        $('supportForm').reset();
    };
    $('guestSupportBtn').addEventListener('click', openSupportModal);

    $('supportForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const restore = showBusy(e.target.querySelector('.auth-btn'), 'Küldés folyamatban');
        try {
            // Token nélkül megy, mert vendégek is írhatnak
            await api(
                'SUBMIT_SUPPORT_TICKET',
                {
                    name: $('supportName').value,
                    email: getUserData()?.email || $('supportEmail').value,
                    subject: $('supportSubject').value,
                    message: $('supportMessage').value
                },
                { auth: false }
            );
            showSuccess('Üzeneted elküldve! Hamarosan válaszolunk. 📧');
            closeSupportModal();
        } catch (error) {
            showError(error.message || 'Nem sikerült elküldeni az üzenetet.');
        } finally {
            restore();
        }
    });

    // --- ÁSZF / Adatvédelem megjelenítő ---
    window.openDocumentModal = function (url, title) {
        const frame = $('documentFrame');
        const loader = $('docLoader');
        $('documentTitle').textContent = title;
        loader.style.display = 'block';
        frame.onload = () => (loader.style.display = 'none');
        frame.src = url;
        openModal('documentModal');
    };
    window.closeDocumentModal = function () {
        closeModal('documentModal');
        setTimeout(() => ($('documentFrame').src = 'about:blank'), 300); // ne villanjon bezárás közben
    };

    // ============================================================
    // TOPLISTA ÉS PUBLIKUS PROFILOK
    // ============================================================

    const MEDALS = ['🥇', '🥈', '🥉'];
    const MIN_RATINGS_FOR_AVG = 3; // ennél kevesebb értékeléssel átlag szerint hátra kerül

    const LEADERBOARD_SORTS = {
        total: {
            compare: (a, b) => b.totalCount - a.totalCount || b.avgScore - a.avgScore,
            metric: (user) => `🍻 ${user.totalCount} db`
        },
        avg: {
            compare: (a, b) =>
                (b.totalCount >= MIN_RATINGS_FOR_AVG) - (a.totalCount >= MIN_RATINGS_FOR_AVG) ||
                b.avgScore - a.avgScore ||
                b.totalCount - a.totalCount,
            metric: (user) => `⭐ ${Number(user.avgScore).toFixed(2)} <small>(${user.totalCount} db)</small>`
        },
        streak: {
            compare: (a, b) =>
                b.longestStreak - a.longestStreak || b.currentStreak - a.currentStreak || b.totalCount - a.totalCount,
            metric: (user) => `🔥 ${user.longestStreak} hét`
        },
        achievements: {
            compare: (a, b) => b.achievementCount - a.achievementCount || b.totalCount - a.totalCount,
            metric: (user) => `🏆 ${user.achievementCount} db`
        }
    };

    let leaderboardData = [];

    const publicProfileKey = (email) => `public_profile_optin_${email}`;
    const nameInitial = (name) => (name || '?').charAt(0).toUpperCase();

    // Alapértelmezés szerint mindenki rejtett (opt-in)
    function isMyProfilePublic() {
        const userData = getUserData();
        return Boolean(userData) && localStorage.getItem(publicProfileKey(userData.email)) === 'true';
    }

    // Megvárható, hogy a szinkron után már a szerver is az új állapotot lássa
    async function setPublicProfileOptIn(enabled, silent = false) {
        const userData = getUserData();
        if (!userData) return;
        localStorage.setItem(publicProfileKey(userData.email), enabled);
        $('publicProfileToggle').checked = enabled;
        if (!silent) {
            showSuccess(
                enabled
                    ? 'Publikus profil bekapcsolva! Mostantól szerepelsz a toplistán. 🏅'
                    : 'Publikus profil kikapcsolva. Lekerültél a toplistáról. 🔒'
            );
        }
        renderLeaderboard();
        await syncSettingsToCloud();
    }

    async function loadLeaderboard() {
        $('leaderboardPodium').innerHTML = '';
        $('leaderboardList').innerHTML = '<div class="recap-spinner"></div>';
        try {
            const result = await api('GET_LEADERBOARD');
            leaderboardData = result.leaderboard || [];
            renderLeaderboard();
        } catch (error) {
            console.error('Toplista betöltési hiba:', error);
            const message = error.message || 'Nem sikerült betölteni a toplistát.';
            $('leaderboardList').innerHTML = `<p class="lb-empty">⚠️ ${escapeHtml(message)}</p>`;
        }
    }

    function renderLeaderboard() {
        const { compare, metric } = LEADERBOARD_SORTS[$('leaderboardSortSelector').value] || LEADERBOARD_SORTS.total;
        const sorted = [...leaderboardData].sort(compare);
        const meTag = (user) => (user.isMe ? ' <span class="lb-me-tag">Te</span>' : '');
        const cardAttributes = (user) =>
            `onclick="openPublicProfile(${toJsArg(user.publicId)})" title="Profil megtekintése"`;

        $('leaderboardPrivacyNote').style.display = isMyProfilePublic() ? 'none' : 'flex';

        $('leaderboardPodium').innerHTML = sorted
            .slice(0, 3)
            .map(
                (user, i) => `
            <div class="podium-spot podium-rank-${i + 1} ${user.isMe ? 'is-me' : ''}" ${cardAttributes(user)}>
                <div class="podium-medal">${MEDALS[i]}</div>
                <div class="podium-avatar">${escapeHtml(nameInitial(user.name))}</div>
                <div class="podium-name">${escapeHtml(user.name)}${meTag(user)}</div>
                ${user.badge ? `<div class="podium-badge">${escapeHtml(user.badge)}</div>` : ''}
                <div class="podium-metric">${metric(user)}</div>
            </div>`
            )
            .join('');

        if (sorted.length === 0) {
            $('leaderboardList').innerHTML =
                '<p class="lb-empty">Még senki sem szerepel a toplistán. Értékelj egy sört, és tiéd lehet az első hely! 🍺</p>';
            return;
        }
        $('leaderboardList').innerHTML = sorted
            .slice(3)
            .map(
                (user, i) => `
            <div class="lb-row ${user.isMe ? 'is-me' : ''}" ${cardAttributes(user)}>
                <span class="lb-rank">${i + 4}.</span>
                <span class="lb-avatar">${escapeHtml(nameInitial(user.name))}</span>
                <span class="lb-name">
                    ${escapeHtml(user.name)}${meTag(user)}
                    ${user.badge ? `<span class="lb-badge">${escapeHtml(user.badge)}</span>` : ''}
                </span>
                <span class="lb-metric">${metric(user)}</span>
            </div>`
            )
            .join('');
    }

    function publicProfileHtml({ stats, topBeers, topDrinks, isMe, isPublic }) {
        const stat = (value, label) =>
            `<div class="pp-stat"><span class="pp-stat-val">${value}</span><span class="pp-stat-label">${label}</span></div>`;
        const fact = (label, value) =>
            value ? `<p class="pp-fact">${label}: <strong>${escapeHtml(value)}</strong></p>` : '';
        const topList = (items, emptyText) =>
            (items || [])
                .map(
                    (item, i) => `
                <div class="pp-top-item">
                    <span class="pp-top-rank">${MEDALS[i] || ''}</span>
                    <span class="pp-top-name">${escapeHtml(item.name)}</span>
                    <span class="pp-top-type">${escapeHtml(item.type)}</span>
                    <span class="pp-top-score">${Number(item.avg).toFixed(2)}</span>
                </div>`
                )
                .join('') || `<p class="pp-empty">${emptyText}</p>`;

        return `
            ${isMe && !isPublic ? '<div class="leaderboard-privacy-note" style="margin-bottom: 15px;"><span>🔒</span><span>A profilod jelenleg privát — ezt az előnézetet csak te látod.</span></div>' : ''}
            <div class="pp-stats-grid">
                ${stat(stats.totalCount, 'Értékelés')}
                ${stat(`⭐ ${Number(stats.avgScore).toFixed(2)}`, 'Átlagpontszám')}
                ${stat(`🔥 ${stats.currentStreak}`, 'Aktuális streak')}
                ${stat(`🏆 ${stats.achievementCount}`, 'Eredmény')}
                ${stat(`🍺 ${stats.beerCount}`, 'Sör')}
                ${stat(`🍹 ${stats.drinkCount}`, 'Ital')}
            </div>
            ${fact('Kedvenc típus', stats.favType)}
            ${fact('Kedvenc hely', stats.favLocation)}
            ${fact('Első értékelés', stats.firstDate)}
            <h4 class="pp-section-title">🍺 Top sörök</h4>
            ${topList(topBeers, 'Még nincs értékelt sör.')}
            <h4 class="pp-section-title">🍹 Top italok</h4>
            ${topList(topDrinks, 'Még nincs értékelt ital.')}`;
    }

    window.openPublicProfile = async function (publicId) {
        const body = $('publicProfileBody');
        $('publicProfileName').textContent = 'Betöltés...';
        $('publicProfileBadge').textContent = '';
        $('publicProfileAvatar').textContent = '🍺';
        body.innerHTML = '<div class="recap-spinner"></div>';
        openModal('publicProfileModal');
        try {
            const profile = await api('GET_PUBLIC_PROFILE', { publicId });
            $('publicProfileName').textContent = profile.name + (profile.isMe ? ' (Te)' : '');
            $('publicProfileBadge').textContent = profile.badge || '';
            $('publicProfileAvatar').textContent = nameInitial(profile.name);
            body.innerHTML = publicProfileHtml(profile);
        } catch (error) {
            $('publicProfileName').textContent = 'Hoppá!';
            body.innerHTML = `<p class="lb-empty">⚠️ ${escapeHtml(error.message || 'A profil nem érhető el.')}</p>`;
        }
    };
    window.closePublicProfileModal = () => closeModal('publicProfileModal');
    closeOnBackdropClick('publicProfileModal', closePublicProfileModal);

    $('leaderboardSortSelector').addEventListener('change', renderLeaderboard);
    $('refreshLeaderboardBtn').addEventListener('click', loadLeaderboard);
    $('publicProfileToggle').addEventListener('change', (e) => setPublicProfileOptIn(e.target.checked));
    $('enablePublicProfileBtn').addEventListener('click', async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        await setPublicProfileOptIn(true);
        button.disabled = false;
        loadLeaderboard();
    });

    // --- Egyszeri bejelentő a toplistáról ---
    function maybeShowLeaderboardAnnouncement() {
        const userData = getUserData();
        if (!userData) return;
        const seenKey = `seen_leaderboard_announce_${userData.email}`;
        if (localStorage.getItem(seenKey)) return;
        localStorage.setItem(seenKey, 'true');
        if (isMyProfilePublic()) return; // másik eszközön már bekapcsolta

        openModal('featureAnnouncementModal');
        setTimeout(() => {
            [0.3, 0.7].forEach((x) =>
                fireConfetti({ particleCount: 60, spread: 75, origin: { x, y: 0.45 }, zIndex: 10050 })
            );
        }, 500);
    }

    window.dismissLeaderboardFeature = () => closeModal('featureAnnouncementModal');
    window.acceptLeaderboardFeature = async function () {
        dismissLeaderboardFeature();
        showSuccess('Publikus profil bekapcsolva! Irány a Toplista! 🏅');
        fireConfetti({ particleCount: 120, spread: 100, origin: { y: 0.6 }, zIndex: 10050 });
        await setPublicProfileOptIn(true, true); // megvárjuk, hogy a listán már szerepeljen
        document.querySelector('.nav-item[data-tab-content="user-leaderboard-content"]')?.click();
    };

    // ============================================================
    // ÖTLETLÁDA
    // ============================================================

    const IDEA_DONE = 'Megcsinálva';
    let ownPendingIdeas = []; // törléshez: a szerver a saját függő ötletek sorszámát várja

    async function handleIdeaSubmit(e) {
        e.preventDefault();
        const restore = showBusy(e.target.querySelector('button'), 'Küldés folyamatban');
        try {
            const result = await api('SUBMIT_IDEA', {
                ideaText: $('ideaText').value,
                isAnonymous: $('ideaAnonymous').checked
            });
            showSuccess(result.message || 'Ötlet sikeresen beküldve! Köszi! 💡');
            $('ideaText').value = '';
            loadUserIdeas();
        } catch (error) {
            showError(error.message || 'Hiba történt.');
        } finally {
            restore();
        }
    }

    async function loadUserIdeas() {
        const pendingList = $('pendingIdeasList');
        pendingList.innerHTML = '<div class="recap-spinner"></div>';
        try {
            const ideas = await api('GET_ALL_IDEAS');
            const doneIdeas = ideas.filter((idea) => idea.status === IDEA_DONE);
            const pendingIdeas = ideas.filter((idea) => idea.status !== IDEA_DONE);
            ownPendingIdeas = pendingIdeas.filter((idea) => idea.isMine).sort((a, b) => a.index - b.index);

            $('hallOfFameList').innerHTML =
                doneIdeas.map(doneIdeaHtml).join('') ||
                '<p style="color:#aaa; font-style:italic;">Még üres a dicsőségfal. Küldj be egy jó ötletet!</p>';
            pendingList.innerHTML =
                pendingIdeas.map(pendingIdeaHtml).join('') ||
                (ideas.length
                    ? ''
                    : '<p style="text-align:center; color:#aaa;">Még nincsenek ötletek. Légy te az első!</p>');
        } catch (error) {
            console.error('Hiba az ötletek betöltésekor:', error);
            pendingList.innerHTML = '<p class="error">Hiba a betöltéskor.</p>';
        }
    }

    const ideaBadgeHtml = (idea) => (idea.badge ? `<span class="fame-badge">${escapeHtml(idea.badge)}</span>` : '');

    const doneIdeaHtml = (idea) => `
        <div class="fame-card">
            <div class="fame-user">
                <span class="fame-avatar">👑</span>
                <span class="fame-name">${escapeHtml(idea.submitter)} ${ideaBadgeHtml(idea)}</span>
            </div>
            <div class="fame-idea">"${escapeHtml(idea.idea)}"</div>
            <div class="fame-footer">Köszönjük az ötletet! • ${escapeHtml(idea.date)}</div>
        </div>`;

    // Szavazógomb + számláló (ötleteknél és ajánlásoknál is)
    const voteHtml = (type, index, { hasVoted, voteCount }) => `
        <div class="vote-container">
            <button class="vote-btn ${hasVoted ? 'active' : ''}" onclick="handleVote('${type}', ${index}, this)">▲</button>
            <span class="vote-count">${escapeHtml(voteCount)}</span>
        </div>`;

    // A sajátomat törölhetem, másét jelenthetem
    function pendingIdeaHtml(idea) {
        const actionBtn = idea.isMine
            ? `<button class="delete-idea-btn" onclick="deleteUserIdea(${ownPendingIdeas.indexOf(idea)})" title="Törlés">🗑️</button>`
            : `<button class="report-idea-btn" onclick="openReportModal('Ötlet', ${idea.index}, ${toJsArg(idea.idea)})" title="Jelentés">🚩</button>`;
        return `
            <div class="pending-idea-card">
                ${voteHtml('idea', idea.index, idea)}
                <div class="pending-content">
                    <h4>${escapeHtml(idea.idea)}</h4>
                    <p>Beküldte: ${escapeHtml(idea.submitter)} ${ideaBadgeHtml(idea)} • ${escapeHtml(idea.date)}</p>
                </div>
                <div class="pending-actions">
                    <div class="pending-status">⏳ ${escapeHtml(idea.status)}</div>
                    ${actionBtn}
                </div>
            </div>`;
    }

    async function loadAllIdeasForAdmin() {
        const tableBody = $('adminIdeasTableBody');
        tableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Betöltés...</td></tr>';
        try {
            const ideas = await api('GET_ALL_IDEAS');
            tableBody.innerHTML =
                ideas
                    .map((idea) => {
                        const isDone = idea.status === IDEA_DONE;
                        return `
                    <tr>
                        <td>${escapeHtml(idea.date)}</td>
                        <td>${escapeHtml(idea.submitter)} <br><small style="color:#aaa;">${escapeHtml(idea.email)}</small></td>
                        <td>${escapeHtml(idea.idea)}</td>
                        <td><span class="status-badge ${isDone ? 'status-done' : 'status-waiting'}">${escapeHtml(idea.status)}</span></td>
                        <td>${isDone ? '✅ Kész' : `<button class="mark-done-btn" onclick="markIdeaAsDone(${idea.index})">🏁 Kész</button>`}</td>
                    </tr>`;
                    })
                    .join('') || '<tr><td colspan="5" class="no-results">Nincsenek beküldött ötletek.</td></tr>';
        } catch (error) {
            console.error('Hiba az ötletek betöltésekor:', error);
            tableBody.innerHTML = '<tr><td colspan="5" class="no-results">Hiba a betöltéskor.</td></tr>';
            showError('Hiba az admin lista betöltésekor.');
        }
    }
    window.loadAllIdeasForAdmin = loadAllIdeasForAdmin;

    window.markIdeaAsDone = async function (index) {
        const question = "Biztosan megjelölöd ezt az ötletet 'Megcsinálva' státusszal? Ezzel kikerül a Dicsőségfalra!";
        if (!confirm(question)) return;
        try {
            await api('UPDATE_IDEA_STATUS', { index, newStatus: IDEA_DONE });
            showSuccess('Státusz frissítve! Irány a dicsőségfal! 🏆');
            loadAllIdeasForAdmin();
        } catch (error) {
            showError(error.message || 'Hiba a mentéskor.');
        }
    };

    // --- Szavazás: a felület azonnal vált, hiba esetén visszaáll ---
    window.handleVote = async function (type, index, button) {
        const counter = button.nextElementSibling;
        const previousCount = parseInt(counter.textContent, 10) || 0;
        const isUpvote = !button.classList.contains('active');

        button.classList.toggle('active', isUpvote);
        counter.textContent = Math.max(0, previousCount + (isUpvote ? 1 : -1));
        if (isUpvote) {
            const rect = button.getBoundingClientRect();
            fireConfetti({
                particleCount: 20,
                spread: 40,
                origin: {
                    x: (rect.left + rect.width / 2) / window.innerWidth,
                    y: (rect.top + rect.height / 2) / window.innerHeight
                },
                colors: ['#ff4500', '#ffd700'],
                disableForReducedMotion: true,
                scalar: 0.6
            });
        }

        try {
            await api('VOTE_CONTENT', { type, index, isUpvote });
        } catch (error) {
            console.error('Hiba a szavazáskor:', error);
            showError('Nem sikerült elmenteni a szavazatot.');
            counter.textContent = previousCount;
            button.classList.toggle('active', !isUpvote);
        }
    };

    // --- Tartalom jelentése ---
    window.openReportModal = function (type, contentId, contentName) {
        $('reportType').value = type;
        $('reportContentId').value = contentId;
        $('reportTargetName').textContent = contentName ? `"${contentName}"` : `#${contentId}`;
        openModal('reportModal', false);
    };
    window.closeReportModal = function () {
        closeModal('reportModal');
        $('reportForm').reset();
    };

    $('reportForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const button = e.target.querySelector('button');
        setLoading(button, true);
        try {
            await api('REPORT_CONTENT', {
                type: $('reportType').value,
                contentId: $('reportContentId').value,
                reason: `${$('reportReason').value} ${$('reportDetails').value}`
            });
            showSuccess('Jelentés sikeresen elküldve! 🛡️');
            closeReportModal();
        } catch (error) {
            showError(error.message || 'Hiba a küldéskor.');
        } finally {
            setLoading(button, false);
        }
    });

    // ============================================================
    // EREDMÉNYEK (ACHIEVEMENTEK) ÉS RANGOK
    // ============================================================

    const SPIRITS = ['Pálinka', 'Whisky', 'Vodka', 'Rum', 'Gin', 'Likőr'];
    const countTypes = (pattern) => (beers) => beers.filter((beer) => pattern.test(beer.type || '')).length;
    const countCategories =
        (...categories) =>
        (beers, drinks) =>
            drinks.filter((drink) => categories.includes(drink.category)).length;
    const countAll = (matches) => (beers, drinks) => [...beers, ...drinks].filter(matches).length;
    const overallAverage = (beers, drinks) => averageOf([...beers, ...drinks]);
    const hasEnoughRatings = (beers, drinks) => beers.length + drinks.length > 5;

    // Az eredmény akkor jár, ha a progress eléri a targetet – kivéve, ahol saját isUnlocked feltétel van
    const ACHIEVEMENTS = [
        // Mennyiség
        ...[
            ['cnt_1', '🍺', 'Első korty', 1],
            ['cnt_5', '🖐️', 'Bemelegítés', 5],
            ['cnt_10', '🔟', 'Amatőr', 10],
            ['cnt_25', '🥉', 'Rendszeres', 25],
            ['cnt_50', '🥈', 'Profi', 50],
            ['cnt_100', '🥇', 'Sörmester', 100]
        ].map(([id, icon, title, target]) => ({
            id,
            icon,
            title,
            target,
            desc: `Értékelj ${target} sört`,
            progress: (beers) => beers.length
        })),
        ...[
            ['drk_1', '🍹', 'Kóstoló', 1],
            ['drk_10', '🍸', 'Mixer', 10],
            ['drk_50', '🥂', 'Sommelier', 50]
        ].map(([id, icon, title, target]) => ({
            id,
            icon,
            title,
            target,
            desc: `Értékelj ${target} italt`,
            progress: (beers, drinks) => drinks.length
        })),
        ...[
            ['total_10', '🚀', 'Kezdő I.', 10, 'Összesen 10 értékelés (Sör+Ital)'],
            ['total_50', '🔥', 'Haladó II.', 50, 'Összesen 50 értékelés'],
            ['total_200', '👑', 'Legenda', 200, 'Összesen 200 értékelés']
        ].map(([id, icon, title, target, desc]) => ({
            id,
            icon,
            title,
            target,
            desc,
            progress: (beers, drinks) => beers.length + drinks.length
        })),

        // Pontszámok
        {
            id: 'score_max',
            icon: '😍',
            title: 'Mennyei',
            desc: 'Adj 10/10 pontot valamire',
            target: 1,
            progress: countAll((item) => toNumber(item.avg) >= 10)
        },
        {
            id: 'score_min',
            icon: '🤢',
            title: 'Moslék',
            desc: 'Adj 2 pont alatt valamire',
            target: 1,
            progress: countAll((item) => toNumber(item.avg) > 0 && toNumber(item.avg) < 2)
        },
        {
            id: 'score_perf_look',
            icon: '👀',
            title: 'Szépkilátás',
            desc: '10-es Külalak',
            target: 1,
            progress: countAll((item) => toNumber(item.look) === 10)
        },
        {
            id: 'score_perf_smell',
            icon: '👃',
            title: 'Illatfelhő',
            desc: '10-es Illat',
            target: 1,
            progress: countAll((item) => toNumber(item.smell) === 10)
        },
        {
            id: 'score_perf_taste',
            icon: '👅',
            title: 'Ízorgia',
            desc: '10-es Íz',
            target: 1,
            progress: countAll((item) => toNumber(item.taste) === 10)
        },
        {
            id: 'avg_high',
            icon: '📈',
            title: 'Szigorú',
            desc: 'Az átlagod 8 felett van (min 5 teszt)',
            target: 8,
            unit: 'pont',
            progress: overallAverage,
            isUnlocked: (beers, drinks) => hasEnoughRatings(beers, drinks) && overallAverage(beers, drinks) > 8
        },
        {
            id: 'avg_low',
            icon: '📉',
            title: 'Kritikus',
            desc: 'Az átlagod 4 alatt van (min 5 teszt)',
            target: 4,
            unit: 'pont',
            lowerIsBetter: true, // itt nincs értelme százalékos sávnak
            progress: overallAverage,
            isUnlocked: (beers, drinks) => hasEnoughRatings(beers, drinks) && overallAverage(beers, drinks) < 4
        },
        {
            id: 'precision',
            icon: '🎯',
            title: 'Tizedes',
            desc: 'Adj nem egész pontszámot (pl. 7.5)',
            target: 1,
            progress: countAll((item) => toNumber(item.avg) % 1 !== 0)
        },

        // Típusok
        {
            id: 'type_ipa',
            icon: '🌲',
            title: 'Komlófej',
            desc: '3 db IPA típusú sör',
            target: 3,
            progress: countTypes(/ipa/i)
        },
        {
            id: 'type_lager',
            icon: '🍞',
            title: 'Klasszikus',
            desc: '5 db Lager/Pilsner',
            target: 5,
            progress: countTypes(/lager|pils/i)
        },
        {
            id: 'type_stout',
            icon: '☕',
            title: 'Feketeöves',
            desc: '3 db Stout/Porter',
            target: 3,
            progress: countTypes(/stout|porter|barna/i)
        },
        {
            id: 'type_fruit',
            icon: '🍒',
            title: 'Gyümölcsös',
            desc: '3 db Gyümölcsös sör',
            target: 3,
            progress: countTypes(/gyüm|meggy|málna/i)
        },
        {
            id: 'type_biza',
            icon: '🌾',
            title: 'Búzamező',
            desc: '3 db Búzasör',
            target: 3,
            progress: countTypes(/búza|wheat|weiss/i)
        },
        {
            id: 'cat_wine',
            icon: '🍷',
            title: 'Borász',
            desc: '3 db Bor',
            target: 3,
            progress: countCategories('Bor')
        },
        {
            id: 'cat_spirit',
            icon: '🥃',
            title: 'Rövid',
            desc: '5 db Tömény (Pálinka, Whisky...)',
            target: 5,
            progress: countCategories(...SPIRITS)
        },
        {
            id: 'type_cocktail',
            icon: '🍹',
            title: 'Koktélkirály',
            desc: '3 db Koktél',
            target: 3,
            progress: countCategories('Koktél')
        },
        {
            id: 'type_champagne',
            icon: '🥂',
            title: 'Pezsgő pillanat',
            desc: '3 db Pezsgő',
            target: 3,
            progress: countCategories('Pezsgő')
        },
        {
            id: 'type_alcohol_free',
            icon: '🧃',
            title: 'Józan Élet',
            desc: '3 db Alkoholmentes tétel',
            target: 3,
            progress: countAll((item) => item.type === 'Nem alkoholos')
        }
    ];

    const LEVELS = [
        { name: 'Kezdő', min: 0, color: '#bdc3c7' },
        { name: 'Lelkes', min: 5, color: '#1abc9c' },
        { name: 'Haladó', min: 10, color: '#3498db' },
        { name: 'Ínyenc', min: 20, color: '#9b59b6' },
        { name: 'Szakértő', min: 35, color: '#e67e22' },
        { name: 'Mester', min: 50, color: '#e74c3c' },
        { name: 'Legenda', min: 75, color: '#f1c40f' }
    ];

    const isAchievementReached = ({ isUnlocked, progress, target }) =>
        isUnlocked
            ? isUnlocked(currentUserBeers, currentUserDrinks)
            : progress(currentUserBeers, currentUserDrinks) >= target;

    // Az eredményeket a szerver számolja és tárolja. A helyi számítás csak azt dönti el, érdemes-e szólni neki.
    async function checkAchievements() {
        const getUnlockedIds = () => new Set((getUserData()?.achievements?.unlocked || []).map(({ id }) => id));
        if (!getUserData()) return;
        const unlockedIds = getUnlockedIds();
        if (!ACHIEVEMENTS.some((achi) => !unlockedIds.has(achi.id) && isAchievementReached(achi))) return;

        try {
            const { achievements } = await api('UPDATE_ACHIEVEMENTS');
            const knownIds = getUnlockedIds();
            const newIds = new Set(achievements.unlocked.map(({ id }) => id).filter((id) => !knownIds.has(id)));
            patchUserData({ achievements });
            ACHIEVEMENTS.filter(({ id }) => newIds.has(id)).forEach(showAchievementToast);
        } catch (error) {
            console.error('Hiba az eredmények mentésekor:', error);
        }
    }

    // A titkos eredményhez az easter_egg.js is ezt hívja
    window.saveAchievementsToCloud = async function (achievements, badge) {
        try {
            const saved = await api('UPDATE_ACHIEVEMENTS', { achievements, badge });
            patchUserData({ achievements: saved.achievements, badge: saved.badge });
        } catch (error) {
            console.error('Hiba az eredmények mentésekor:', error);
        }
    };

    function renderAchievements() {
        const { achievements, badge } = getUserData() || {};
        const unlocked = achievements?.unlocked || [];
        const unlockDates = new Map(unlocked.map(({ id, date }) => [id, date]));

        const levelIndex = LEVELS.findLastIndex((level) => unlocked.length >= level.min);
        const level = LEVELS[levelIndex];
        renderLevelProgress(unlocked.length, level, LEVELS[levelIndex + 1]);

        $('achievementsGrid').innerHTML = ACHIEVEMENTS.map((achi) =>
            achievementHtml(achi, unlockDates.has(achi.id), unlockDates.get(achi.id))
        ).join('');
        updateBadgeSelector(LEVELS.slice(0, levelIndex + 1), badge);
    }
    window.renderAchievements = renderAchievements;

    function renderLevelProgress(count, level, nextLevel) {
        Object.assign($('currentLevelDisplay').style, {
            background: level.color,
            boxShadow: `0 0 10px ${level.color}`
        });
        $('currentLevelDisplay').textContent = level.name;

        const bar = $('achievementProgressBar');
        const text = $('achievementProgressText');
        if (!nextLevel) {
            bar.style.width = '100%';
            bar.style.background = 'linear-gradient(90deg, #f1c40f, #e67e22)';
            text.textContent = `🏆 MAX SZINT ELÉRVE! (${count} db)`;
            return;
        }
        const percent = ((count - level.min) / (nextLevel.min - level.min)) * 100;
        bar.style.width = `${percent}%`;
        bar.style.background = `linear-gradient(90deg, ${level.color}, ${nextLevel.color})`;
        text.innerHTML = `
            <div class="level-progress-row">
                <span class="level-progress-count">${count} / ${nextLevel.min}</span>
                <span class="level-progress-left">Még <b>${nextLevel.min - count} db</b> <span>(${Math.round(percent)}%)</span></span>
            </div>`;
    }

    function achievementHtml(achi, isUnlocked, date) {
        const { icon, title, desc, target, unit = '', lowerIsBetter } = achi;
        let footer = '';
        if (isUnlocked) {
            if (date) footer = `<div class="achi-date">Megszerezve: ${escapeHtml(date)}</div>`;
        } else {
            const current = achi.progress(currentUserBeers, currentUserDrinks);
            const percent = lowerIsBetter ? 0 : Math.min(100, (current / target) * 100);
            footer = `
                <div class="achi-progress-container">
                    <div class="achi-progress-text">${unit ? current.toFixed(1) : current} / ${target} ${unit}</div>
                    <div class="achi-progress-bar-bg"><div class="achi-progress-bar-fill" style="width: ${percent}%"></div></div>
                </div>`;
        }
        return `
            <div class="achi-card ${isUnlocked ? 'unlocked' : ''}" title="${title}">
                <span class="achi-icon">${icon}</span>
                <div class="achi-title">${title}</div>
                <div class="achi-desc">${desc}</div>
                ${footer}
                <div class="achi-status">${isUnlocked ? '✅' : '🔒'}</div>
            </div>`;
    }

    // Csak a már elért rangok közül lehet választani
    function updateBadgeSelector(reachedLevels, currentBadge) {
        $('userBadgeSelector').innerHTML =
            '<option value="">Nincs</option>' +
            reachedLevels
                .map(
                    ({ name }) => `<option value="${name}" ${name === currentBadge ? 'selected' : ''}>${name}</option>`
                )
                .join('');
    }

    $('userBadgeSelector').addEventListener('change', async (e) => {
        const badge = e.target.value;
        try {
            const saved = await api('UPDATE_ACHIEVEMENTS', { badge });
            patchUserData({ achievements: saved.achievements, badge: saved.badge });
            showSuccess('Rang sikeresen beállítva!');
        } catch (error) {
            handleApiError(error, 'Nem sikerült a rang mentése.');
        }
        updateHeaderBadge();
        renderAchievements();
    });

    function showAchievementToast({ icon, title, desc }) {
        const toast = document.createElement('div');
        toast.className = 'achievement-toast';
        toast.innerHTML = `
            <div style="font-size: 2rem;">${icon}</div>
            <div>
                <div style="font-weight:700; color:#ffd700; font-size:0.8rem; text-transform:uppercase;">Új Eredmény!</div>
                <div style="font-weight:600; font-size:1rem;">${title}</div>
                <div style="font-size:0.8rem; opacity:0.8;">${desc}</div>
            </div>`;
        document.body.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('active'));
        setTimeout(() => {
            toast.classList.remove('active');
            setTimeout(() => toast.remove(), 500);
        }, 4000);
    }

    // ============================================================
    // AJÁNLÁSOK
    // ============================================================

    const REC_CATEGORIES = {
        Sör: ['IPA', 'Lager', 'Pilsner', 'Stout', 'Porter', 'Búza', 'Gyümölcsös', 'Ale', 'Egyéb'],
        Ital: [
            'Energia ital',
            'Bor',
            'Pezsgő',
            'Vermut',
            'Pálinka',
            'Whisky',
            'Vodka',
            'Rum',
            'Gin',
            'Likőr',
            'Koktél',
            'Üdítő',
            'Egyéb'
        ]
    };
    const recCategoryOptions = (type) =>
        (REC_CATEGORIES[type] || []).map((category) => `<option value="${category}">${category}</option>`).join('');

    window.updateRecCategoryOptions = () => ($('recCategory').innerHTML = recCategoryOptions($('recItemType').value));

    // Paraméter nélkül új ajánlás, indexszel szerkesztés
    window.openRecModal = function (editIndex = -1) {
        closeFabMenu();
        const isNew = editIndex === -1;
        const rec = allRecommendationsData.find((item) => item.originalIndex === editIndex);
        if (!isNew && !rec) return;

        $('addRecForm').reset();
        $('recEditIndex').value = editIndex;
        $('recModalTitle').textContent = isNew ? 'Mit ajánlasz?' : 'Ajánlás Szerkesztése ✏️';
        $('recSubmitBtnText').textContent = isNew ? 'AJÁNLÁS BEKÜLDÉSE 🚀' : 'MÓDOSÍTÁS MENTÉSE 💾';
        if (!isNew) {
            $('recItemName').value = rec.itemName;
            $('recItemType').value = rec.type;
            $('recDescription').value = rec.description;
            $('recAnonymous').checked = rec.isAnon;
        }
        updateRecCategoryOptions();
        if (!isNew) $('recCategory').value = rec.category;
        openModal('addRecModal');
    };
    window.closeRecModal = () => closeModal('addRecModal');

    $('addRecForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const originalIndex = parseInt($('recEditIndex').value, 10);
        const isNew = originalIndex === -1;
        const restore = showBusy(e.target.querySelector('.auth-btn'), 'Küldés folyamatban');
        try {
            await api(isNew ? 'ADD_RECOMMENDATION' : 'EDIT_RECOMMENDATION', {
                itemName: $('recItemName').value,
                itemType: $('recItemType').value,
                category: $('recCategory').value,
                description: $('recDescription').value,
                isAnonymous: $('recAnonymous').checked,
                ...(!isNew && { originalIndex })
            });
            showSuccess(isNew ? 'Ajánlás sikeresen beküldve! 📢' : 'Sikeres módosítás! ✅');
            closeRecModal();
            loadRecommendations();
        } catch (error) {
            showError(error.message || 'Hiba történt.');
        } finally {
            restore();
        }
    });

    async function loadRecommendations() {
        const container = $('recommendationsList');
        container.innerHTML = '<div class="recap-spinner"></div>';
        try {
            allRecommendationsData = (await api('GET_RECOMMENDATIONS')) || [];
            applyRecFilters();
        } catch (error) {
            console.error('Hiba az ajánlások betöltésekor:', error);
            container.innerHTML = '<p class="error">Hiba a betöltéskor.</p>';
        }
    }

    function applyRecFilters() {
        const type = $('filterRecType').value;
        const category = $('filterRecCategory').value;
        const onlyMine = $('filterMyRecs').checked;
        $('recommendationsList').innerHTML =
            allRecommendationsData
                .filter(
                    (rec) =>
                        (type === 'all' || rec.type === type) &&
                        (category === 'all' || rec.category === category) &&
                        (!onlyMine || rec.isMine)
                )
                .map(recommendationHtml)
                .join('') || '<p class="rec-no-results">Nincs találat a szűrésre.</p>';
    }

    function recommendationHtml(rec) {
        const isBeer = rec.type === 'Sör';
        const index = rec.originalIndex;
        const actionBtns = rec.isMine
            ? `<button class="edit-rec-btn" onclick="openRecModal(${index})" title="Szerkesztés">✏️</button>
               <button class="delete-rec-btn" onclick="deleteUserRecommendation(${index})" title="Törlés">🗑️</button>`
            : `<button class="report-btn" onclick="openReportModal('Ajánlás', ${index}, ${toJsArg(rec.itemName)})" title="Jelentés">🚩</button>`;
        const badge =
            rec.badge && !rec.isAnon ? `<span class="user-badge-display tiny">${escapeHtml(rec.badge)}</span>` : '';

        return `
            <div class="rec-card ${isBeer ? 'type-beer' : 'type-drink'}">
                <div class="rec-action-btns">${actionBtns}</div>
                <div style="display: flex; gap: 15px;">
                    ${voteHtml('recommendation', index, rec)}
                    <div class="rec-main-content" style="flex: 1;">
                        <div class="rec-header">
                            <div>
                                <div class="rec-item-name">${escapeHtml(rec.itemName)}</div>
                                <div class="rec-sub-info">${escapeHtml(rec.category)}</div>
                            </div>
                            <div class="rec-type-badge">${isBeer ? '🍺' : '🍹'} ${escapeHtml(rec.type)}</div>
                        </div>
                        <div class="rec-desc">"${escapeHtml(rec.description)}"</div>
                    </div>
                </div>
                <div class="rec-footer">
                    <div class="rec-user ${rec.isAnon ? 'anon' : ''}">
                        <span>${rec.isAnon ? '🕵️' : '👤'}</span>
                        <span>${escapeHtml(rec.submitter)}</span>
                        ${badge}
                    </div>
                    <div class="rec-meta">
                        <div class="rec-date">${escapeHtml(rec.date)}</div>
                        ${rec.isEdited ? '<span class="rec-edited-tag">(módosítva)</span>' : ''}
                    </div>
                </div>
            </div>`;
    }

    $('filterRecType').addEventListener('change', (e) => {
        $('filterRecCategory').innerHTML =
            `<option value="all">Összes kategória</option>${recCategoryOptions(e.target.value)}`;
        applyRecFilters();
    });
    $('filterRecCategory').addEventListener('change', applyRecFilters);
    $('filterMyRecs').addEventListener('change', applyRecFilters);

    // ============================================================
    // TÖRLÉS MEGERŐSÍTÉSSEL (sör, ital, ötlet, ajánlás)
    // ============================================================

    // Egy törlő ablak: open(index) megnyitja, close() bezárja, confirm() töröl
    function createDeleteDialog(
        name,
        { action, indexField = 'index', findItem, texts, successText, errorText, reload }
    ) {
        const modalId = `delete${name}Modal`;
        const input = $(`delete${name}ConfirmInput`);
        const button = $(`finalDelete${name}Btn`);
        const buttonText = button.textContent;
        let pendingIndex = null;

        const close = () => {
            closeModal(modalId);
            pendingIndex = null;
        };
        return {
            open(index) {
                const item = findItem(index);
                if (!item) return;
                pendingIndex = index;
                Object.entries(texts(item)).forEach(
                    ([suffix, text]) => ($(`delete${name}${suffix}`).textContent = text)
                );
                requireTypedConfirmation(input, button, isDeleteConfirmed);
                openModal(modalId, false);
            },
            close,
            async confirm() {
                if (!isDeleteConfirmed(input.value) || pendingIndex === null) return;
                button.textContent = 'Törlés folyamatban...';
                button.disabled = true;
                try {
                    await api(action, { [indexField]: pendingIndex });
                    showSuccess(successText);
                    close();
                    reload();
                } catch (error) {
                    handleApiError(error, errorText);
                } finally {
                    button.textContent = buttonText;
                    button.disabled = false;
                }
            }
        };
    }

    const collectionDeleteDialog = (kind) => {
        const { nameField, categoryField, getItems, reload } = COLLECTIONS[kind];
        const isBeer = kind === 'beer';
        return createDeleteDialog(capitalize(kind), {
            action: `DELETE_USER_${kind.toUpperCase()}`,
            findItem: (index) => getItems()[index],
            texts: (item) => ({
                Name: item[nameField],
                Details: `${item[categoryField]} • ${item.location} • Átlag: ${item.avg}`
            }),
            successText: `${isBeer ? 'Sör' : 'Ital'} sikeresen törölve! 🗑️`,
            errorText: `Nem sikerült törölni ${isBeer ? 'a sört' : 'az italt'}.`,
            reload
        });
    };

    const deleteDialogs = {
        Beer: collectionDeleteDialog('beer'),
        Drink: collectionDeleteDialog('drink'),
        Idea: createDeleteDialog('Idea', {
            action: 'DELETE_USER_IDEA',
            findItem: (index) => ownPendingIdeas[index],
            texts: ({ idea }) => ({ Text: `"${idea}"` }),
            successText: 'Ötlet sikeresen törölve! 🗑️',
            errorText: 'Nem sikerült törölni az ötletet.',
            reload: loadUserIdeas
        }),
        Rec: createDeleteDialog('Rec', {
            action: 'DELETE_USER_RECOMMENDATION',
            indexField: 'originalIndex',
            findItem: (index) => allRecommendationsData.find((rec) => rec.originalIndex === index),
            texts: (rec) => ({
                Name: rec.itemName,
                Details: `${rec.type} • ${rec.category}`,
                Desc: rec.description
            }),
            successText: 'Ajánlás sikeresen törölve! 🗑️',
            errorText: 'Nem sikerült törölni az ajánlást.',
            reload: loadRecommendations
        })
    };

    // A HTML gombok ezeken a neveken hívják: closeDeleteBeerModal(), confirmDeleteBeer() stb.
    Object.entries(deleteDialogs).forEach(([name, dialog]) => {
        window[`closeDelete${name}Modal`] = dialog.close;
        window[`confirmDelete${name}`] = dialog.confirm;
    });
    window.deleteUserBeer = deleteDialogs.Beer.open;
    window.deleteUserDrink = deleteDialogs.Drink.open;
    window.deleteUserIdea = deleteDialogs.Idea.open;
    window.deleteUserRecommendation = deleteDialogs.Rec.open;

    // ============================================================
    // MIT IGYAK MA? (RULETT)
    // ============================================================

    let isSpinning = false;
    let currentPool = []; // a szűrőknek megfelelő tételek

    const pickerSelects = document.querySelectorAll('.picker-filter-grid select');

    function hideWinnerDetails() {
        Object.assign($('winnerDetails').style, { opacity: '0', height: '0' });
    }

    window.openRandomPickerModal = function () {
        closeFabMenu();
        $('rouletteText').textContent = '❓';
        $('rouletteText').className = 'roulette-text';
        hideWinnerDetails();
        $('pickerTypeFilter').value = 'all';
        $('pickerScoreFilter').value = '0';
        populatePickerFilters();
        updateRouletteStats();
        openModal('randomPickerModal', false);
    };
    window.closeRandomPickerModal = function () {
        if (!isSpinning) closeModal('randomPickerModal');
    };

    // Sörnél a "type", italnál a "category" a fajta
    function getPickerItems() {
        const type = $('pickerTypeFilter').value;
        const beers = currentUserBeers.map((beer) => ({ ...beer, _source: 'Sör', _cat: beer.type }));
        const drinks = currentUserDrinks.map((drink) => ({ ...drink, _source: 'Ital', _cat: drink.category }));
        return [...(type === 'drink' ? [] : beers), ...(type === 'beer' ? [] : drinks)];
    }

    function populatePickerFilters() {
        const fillSelect = (select, defaultText, values) => {
            const previous = select.value;
            const unique = [...new Set(values.filter(Boolean).map(String))].sort();
            select.innerHTML =
                `<option value="all">${defaultText}</option>` +
                unique.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
            select.value = unique.includes(previous) ? previous : 'all';
        };
        const items = getPickerItems();
        fillSelect(
            $('pickerCategoryFilter'),
            'Bármilyen fajta',
            items.map((item) => item._cat)
        );
        fillSelect(
            $('pickerLocationFilter'),
            'Bárhol',
            items.map((item) => item.location)
        );
    }

    window.handlePickerTypeChange = function () {
        $('pickerCategoryFilter').value = 'all'; // a sörfajták italnál nem érvényesek
        populatePickerFilters();
        updateRouletteStats();
    };

    window.updateRouletteStats = function () {
        const minScore = parseFloat($('pickerScoreFilter').value);
        const category = $('pickerCategoryFilter').value;
        const location = $('pickerLocationFilter').value;

        currentPool = getPickerItems().filter(
            (item) =>
                toNumber(item.avg) >= minScore &&
                (category === 'all' || String(item._cat) === category) &&
                (location === 'all' || String(item.location) === location)
        );

        const hasItems = currentPool.length > 0;
        const spinBtn = $('spinBtn');
        $('poolCountDisplay').textContent = `${currentPool.length} db`;
        $('poolAvgDisplay').textContent = hasItems ? averageOf(currentPool).toFixed(2) : '0.0';
        spinBtn.disabled = !hasItems;
        spinBtn.style.opacity = hasItems ? '1' : '0.5';
        spinBtn.textContent = hasItems ? 'PÖRGETÉS! 🎰' : 'NINCS TALÁLAT 🚫';
    };

    window.startRoulette = function () {
        if (isSpinning || currentPool.length === 0) return;
        isSpinning = true;
        $('spinBtn').disabled = true;
        $('spinBtn').textContent = 'PÖRGÉS... 🎰';
        pickerSelects.forEach((select) => (select.disabled = true));
        $('rouletteText').className = 'roulette-text blur';
        hideWinnerDetails();

        let spinsLeft = 30 + Math.floor(Math.random() * 10);
        let delay = 50;
        const spin = () => {
            const item = currentPool[Math.floor(Math.random() * currentPool.length)];
            $('rouletteText').textContent = itemName(item);
            if (--spinsLeft <= 0) return showWinner(item);
            // A végéhez közeledve egyre jobban lassul
            if (spinsLeft < 5) delay += 100;
            else if (spinsLeft < 10) delay += 40;
            else if (spinsLeft < 20) delay += 10;
            setTimeout(spin, delay);
        };
        spin();
    };

    function showWinner(item) {
        $('rouletteText').className = 'roulette-text winner';
        $('winnerType').textContent = `${item._source} • ${item.type || item.category || ''}`;
        $('winnerScore').textContent = `${item.avg} pont ⭐`;
        $('winnerLoc').textContent = `📍 ${item.location || 'Ismeretlen hely'}`;
        Object.assign($('winnerDetails').style, { opacity: '1', height: 'auto' });
        fireConfetti({
            particleCount: 150,
            spread: 70,
            origin: { y: 0.6 },
            colors: ['#8a73ff', '#ffd700', '#ffffff']
        });

        isSpinning = false;
        $('spinBtn').disabled = false;
        $('spinBtn').textContent = 'ÚJRA PÖRGETÉS 🔄';
        pickerSelects.forEach((select) => (select.disabled = false));
    }

    // ============================================================
    // FOGYASZTÁSI NAPLÓ
    // ============================================================

    let consSelectedBeer = null;
    let consQty = 1;

    async function loadConsBeerList() {
        await loadConsumptionData();
        $('consBeerList').innerHTML =
            currentUserBeers
                .map(
                    (beer) => `
                <div class="cons-row" data-id="${escapeHtml(beer.id)}">
                    <span class="cons-icon">🍺</span>
                    <div class="cons-info">
                        <div class="cons-name">${escapeHtml(beer.beerName)}</div>
                        <div class="cons-meta">${escapeHtml(beer.type)} · ${escapeHtml(beer.beerPercentage || 0)}%</div>
                    </div>
                    <div class="cons-score">${escapeHtml(beer.avg || '–')}</div>
                    <div class="cons-stats">
                        <div class="cons-bubble"></div>
                        <div class="cons-track"><div class="cons-fill"></div></div>
                        <div class="cons-dl"></div>
                    </div>
                </div>`
                )
                .join('') || '<p class="cons-empty">Még nincsenek értékelt söreid.</p>';
        updateConsRows();
        renderConsToday();
        filterConsList();
    }

    // Mai összesítő a naplóbejegyzésekből (a szerver UTC időt tárol)
    function renderConsToday() {
        const today = new Date().toDateString();
        const entries = currentConsEntries.filter(
            ({ date }) => new Date(`${String(date).replace(' ', 'T')}Z`).toDateString() === today
        );
        $('consTodayGlasses').textContent = sumBy(entries, (entry) => entry.qty);
        $('consTodayDl').textContent = sumBy(entries, (entry) => entry.totalDl);
        $('consTodayUnits').textContent = sumBy(entries, alcoholUnits).toFixed(1);
    }

    const getConsRows = () => $('consBeerList').querySelectorAll('.cons-row');

    // Darabszám-buborékok és sávok frissítése az aktuális fogyasztási adatokból
    function updateConsRows() {
        const maxCount = Math.max(1, ...Object.values(currentConsMap).map(({ count }) => count));
        getConsRows().forEach((row) => {
            const { count, totalDl } = currentConsMap[row.dataset.id] || { count: 0, totalDl: 0 };
            const bubble = row.querySelector('.cons-bubble');
            bubble.textContent = count ? `${count}x` : '—';
            bubble.classList.toggle('some', count > 0 && count < 4);
            bubble.classList.toggle('many', count >= 4);
            row.querySelector('.cons-fill').style.width = `${Math.round((count / maxCount) * 100)}%`;
            row.querySelector('.cons-dl').textContent = totalDl > 0 ? `${totalDl} dl` : '';
            row.classList.toggle('selected', row.dataset.id === String(consSelectedBeer?.id));
        });
    }

    $('consBeerList').addEventListener('click', (e) => {
        const row = e.target.closest('.cons-row');
        if (!row) return;
        consSelectedBeer = currentUserBeers.find((beer) => String(beer.id) === row.dataset.id);
        getConsRows().forEach((r) => r.classList.toggle('selected', r === row));
        $('consSelName').textContent = consSelectedBeer.beerName;
        $('consSelectedPanel').style.display = 'block';
        consUpdateTotal();
    });

    const getGlassSize = () => parseInt($('consVolSelect').value, 10);

    function setConsQty(quantity) {
        consQty = Math.max(1, Math.min(10, quantity));
        $('consQtyVal').textContent = consQty;
        consUpdateTotal();
    }
    window.consChangeQty = (change) => setConsQty(consQty + change);
    window.consUpdateTotal = () => ($('consTotalVol').textContent = `= ${getGlassSize() * consQty} dl`);

    window.consLogEntry = async function () {
        if (!consSelectedBeer) return;
        const button = document.querySelector('#consSelectedPanel .auth-btn');
        const { id, beerName, beerPercentage } = consSelectedBeer;
        const qty = consQty;
        const dlPerGlass = getGlassSize();
        const totalDl = dlPerGlass * qty;

        setLoading(button, true);
        try {
            const entry = { beerName, beerId: id, qty, dlPerGlass, totalDl, abv: toNumber(beerPercentage) };
            await api('ADD_CONSUMPTION', entry);

            // A helyi napló is frissül, így a statisztika újratöltés nélkül pontos
            currentConsEntries.push({ ...entry, date: new Date().toISOString().replace('T', ' ').slice(0, 19) });
            renderConsToday();

            const previous = currentConsMap[id] || { count: 0, totalDl: 0 };
            currentConsMap[id] = { count: previous.count + qty, totalDl: previous.totalDl + totalDl };
            updateConsRows();
            setConsQty(1);
            showSuccess('Fogyasztás rögzítve! 🍻');
        } catch (error) {
            console.error('Hiba a fogyasztás rögzítésekor:', error);
            showError('Hiba a rögzítésnél, próbáld újra.');
        } finally {
            setLoading(button, false);
        }
    };

    window.filterConsList = function () {
        const term = $('consSearchInput').value.toLowerCase();
        getConsRows().forEach((row) => {
            const matches = row.querySelector('.cons-name').textContent.toLowerCase().includes(term);
            row.style.display = matches ? '' : 'none';
        });
    };

    // ============================================================
    // BEÁLLÍTÁSOK
    // ============================================================

    const cursorToggles = [$('userCursorToggle'), $('adminCursorToggle')];

    // A kurzor beállítása felhasználónként tárolódik; vendégként nincs kulcs
    function getCursorPrefKey() {
        if (adminView.style.display === 'block') return 'cursor_pref_admin_user';
        const userData = getUserData();
        return userData && userView.style.display === 'block' ? `cursor_pref_${userData.email}` : null;
    }

    function applyCursorPreference() {
        const key = getCursorPrefKey();
        if (!key) return;
        const isActive = localStorage.getItem(key) !== 'false'; // alapértelmezés: bekapcsolva
        document.body.classList.toggle('custom-cursor-active', isActive);
        cursorToggles.forEach((toggle) => (toggle.checked = isActive));
    }

    cursorToggles.forEach((toggle) => {
        toggle.addEventListener('change', () => {
            const key = getCursorPrefKey();
            if (!key) return;
            localStorage.setItem(key, toggle.checked);
            applyCursorPreference();
            syncSettingsToCloud();
            showSuccess(toggle.checked ? 'Sör kurzor bekapcsolva! 🍺' : 'Sör kurzor kikapcsolva.');
        });
    });

    function updateSettingsUI() {
        applyCursorPreference();
        const userData = getUserData();
        if (!userData) return;
        user2FAToggle.checked = userData.has2FA === true;
        $('publicProfileToggle').checked = isMyProfilePublic();
        updateGoogleLinkBox(userData.isGoogleLinked);
    }

    function updateGoogleLinkBox(isLinked) {
        const box = $('googleLinkBtn');
        if (isLinked) {
            box.dataset.state = 'linked';
            box.innerHTML = `
                <div class="google-linked">
                    <span class="google-linked-label"><span>✅</span> Összekötve</span>
                    <button type="button" onclick="unlinkGoogleAccount()">Leválasztás ❌</button>
                </div>`;
            return;
        }
        // A Google gombot csak egyszer kell kirajzolni
        if (typeof google === 'undefined' || box.dataset.state === 'unlinked') return;
        box.dataset.state = 'unlinked';
        box.innerHTML = '';
        google.accounts.id.renderButton(box, {
            theme: 'filled_black',
            size: 'medium',
            text: 'continue_with',
            width: '250'
        });
    }

    // --- Nézet mód és lista limit ---
    const viewModeSelector = $('viewModeSelector');
    const listLimitSelector = $('listLimitSelector');
    const selectedText = (select) => select.options[select.selectedIndex].text;

    function applyViewMode(mode) {
        document.body.classList.toggle('force-card-view', mode === 'cards');
        document.body.classList.toggle('force-table-view', mode === 'table');
    }

    function rerenderLoadedCollections() {
        Object.keys(COLLECTIONS)
            .filter((kind) => COLLECTIONS[kind].getItems().length > 0)
            .forEach(renderSortedCollection);
    }

    function initViewSettings() {
        viewModeSelector.value = localStorage.getItem('preferredViewMode') || 'auto';
        listLimitSelector.value = localStorage.getItem('preferredListLimit') || '50';
        applyViewMode(viewModeSelector.value);
    }

    viewModeSelector.addEventListener('change', () => {
        localStorage.setItem('preferredViewMode', viewModeSelector.value);
        applyViewMode(viewModeSelector.value);
        syncSettingsToCloud();
        showSuccess(`Nézet átállítva: ${selectedText(viewModeSelector)}`);
    });

    listLimitSelector.addEventListener('change', () => {
        localStorage.setItem('preferredListLimit', listLimitSelector.value);
        rerenderLoadedCollections();
        syncSettingsToCloud();
        showSuccess(`Limit frissítve: ${selectedText(listLimitSelector)}`);
    });

    // --- Szinkronizálás a felhővel ---
    async function syncSettingsToCloud() {
        const userData = getUserData();
        if (!userData || userData.isAdmin) return;
        try {
            await api('SAVE_SETTINGS', {
                settings: {
                    cursorActive: localStorage.getItem(`cursor_pref_${userData.email}`) !== 'false',
                    theme: getSavedTheme() || {},
                    viewMode: localStorage.getItem('preferredViewMode') || 'auto',
                    listLimit: localStorage.getItem('preferredListLimit') || '50',
                    headerCollapsed: localStorage.getItem('headerCollapsedPreference') === 'true',
                    publicProfileOptIn: isMyProfilePublic()
                }
            });
        } catch (error) {
            console.warn('Nem sikerült menteni a beállításokat:', error);
        }
    }

    // Csak letölt és alkalmaz, visszaküldeni nem kell
    function applyCloudSettings(settings, email) {
        if (!settings) return;
        const { cursorActive, theme, viewMode, listLimit, headerCollapsed, publicProfileOptIn } = settings;
        const isTrue = (value) => value === true || value === 'true';

        if (cursorActive !== undefined) localStorage.setItem(`cursor_pref_${email}`, isTrue(cursorActive));
        if (publicProfileOptIn !== undefined) {
            localStorage.setItem(publicProfileKey(email), isTrue(publicProfileOptIn));
        }
        if (theme && Object.keys(theme).length > 0) {
            localStorage.setItem('userTheme', JSON.stringify(theme));
            loadThemeFromStorage();
        }
        if (headerCollapsed !== undefined) setHeaderCollapsed(isTrue(headerCollapsed));
        if (viewMode) localStorage.setItem('preferredViewMode', viewMode);
        const limitChanged = listLimit && String(listLimit) !== listLimitSelector.value;
        if (listLimit) localStorage.setItem('preferredListLimit', listLimit);
        initViewSettings();
        if (limitChanged) rerenderLoadedCollections();
        applyCursorPreference();
    }

    // --- Adatvédelmi frissítés: új verziónál elég a kulcsot átírni ---
    const POLICY_KEY = 'policy_accepted_2025_google_login';

    function checkPolicyUpdate() {
        if (!localStorage.getItem(POLICY_KEY)) openModal('policyUpdateModal');
    }
    window.acceptPolicyUpdate = function () {
        localStorage.setItem(POLICY_KEY, 'true');
        closeModal('policyUpdateModal');
        showSuccess('Köszönjük! Tesztelést! 🍺');
    };

    // ============================================================
    // TÉMÁK
    // ============================================================

    // Témamező → CSS változó; a beviteli mezők id-je a mező neve, illetve mezőnév + "Text"
    const THEME_FIELDS = {
        bgColor1: '--bg-color-1',
        bgColor2: '--bg-color-2',
        bgColor3: '--bg-color-3',
        textColor: '--text-primary',
        textSecondary: '--text-secondary',
        accentColor: '--accent-color'
    };

    const createPreset = (name, bgColor1, bgColor2, bgColor3, textColor, textSecondary, accentColor) => ({
        name,
        bgColor1,
        bgColor2,
        bgColor3,
        textColor,
        textSecondary,
        accentColor
    });
    const PRESET_THEMES = {
        'dark-purple': createPreset('Sötét Lila', '#1f005c', '#10002b', '#000000', '#e0e0e0', '#b0b0b0', '#8a73ff'),
        ocean: createPreset('Óceán', '#0f2027', '#203a43', '#2c5364', '#e8f4f8', '#b0c4de', '#4fc3f7'),
        sunset: createPreset('Naplemente', '#FF512F', '#DD2476', '#000000', '#fff0f0', '#ffb3b3', '#ff6b9d'),
        forest: createPreset('Erdő', '#134E5E', '#71B280', '#000000', '#e8f5e9', '#a5d6a7', '#66bb6a'),
        midnight: createPreset('Éjfél', '#232526', '#414345', '#000000', '#e0e0e0', '#9e9e9e', '#78909c'),
        aurora: createPreset('Aurora', '#00467F', '#A5CC82', '#000000', '#e8f5e9', '#b2dfdb', '#4db6ac'),
        fire: createPreset('Tűz', '#C33764', '#1D2671', '#000000', '#ffe0e0', '#ffb3b3', '#f48fb1'),
        cyber: createPreset('Cyber', '#0F2027', '#2C5364', '#000000', '#00ff9f', '#00d4aa', '#00ffff')
    };
    const presetButtons = document.querySelectorAll('.theme-preset-btn');

    const themeGradient = ({ bgColor1, bgColor2, bgColor3 }) =>
        `linear-gradient(135deg, ${bgColor1} 0%, ${bgColor2} 50%, ${bgColor3} 100%)`;

    function getSavedTheme() {
        try {
            return JSON.parse(localStorage.getItem('userTheme'));
        } catch {
            return null;
        }
    }

    function markActivePreset(preset) {
        presetButtons.forEach((button) => button.classList.toggle('active', button.dataset.theme === preset));
    }

    function loadThemeFromStorage() {
        const theme = getSavedTheme();
        if (theme?.bgColor1) applyTheme(theme);
    }

    function applyTheme(theme) {
        Object.entries(THEME_FIELDS).forEach(([field, cssVariable]) => {
            document.documentElement.style.setProperty(cssVariable, theme[field]);
        });
        document.body.classList.add('custom-theme');
        document.body.style.background = themeGradient(theme);
        document.body.style.backgroundAttachment = 'fixed';
        markActivePreset(theme.preset);
        fillThemeInputs(theme);
        updateThemePreview(theme);
    }

    function fillThemeInputs(theme) {
        Object.keys(THEME_FIELDS).forEach((field) => {
            $(field).value = theme[field];
            $(`${field}Text`).value = theme[field];
        });
    }

    const readThemeInputs = () => Object.fromEntries(Object.keys(THEME_FIELDS).map((field) => [field, $(field).value]));

    function updateThemePreview(theme) {
        $('themePreviewBg').style.background = themeGradient(theme);
        $('previewText').style.color = theme.textColor;
        $('previewSecondary').style.color = theme.textSecondary;
        $('previewAccent').style.color = theme.accentColor;
    }

    function saveTheme(theme, message) {
        applyTheme(theme);
        localStorage.setItem('userTheme', JSON.stringify(theme));
        syncSettingsToCloud();
        showSuccess(message);
    }

    presetButtons.forEach((button) => {
        button.addEventListener('click', () => {
            const preset = button.dataset.theme;
            const theme = { ...PRESET_THEMES[preset], preset };
            saveTheme(theme, `✨ Téma alkalmazva: ${theme.name}`);
        });
    });

    Object.keys(THEME_FIELDS).forEach((field) => {
        const colorInput = $(field);
        const textInput = $(`${field}Text`);
        colorInput.addEventListener('input', () => {
            textInput.value = colorInput.value;
            updateThemePreview(readThemeInputs());
        });
        textInput.addEventListener('input', () => {
            if (!/^#[0-9a-f]{6}$/i.test(textInput.value)) return;
            colorInput.value = textInput.value;
            updateThemePreview(readThemeInputs());
        });
    });

    $('applyCustomTheme').addEventListener('click', () => {
        saveTheme({ ...readThemeInputs(), preset: null }, '✨ Egyéni téma alkalmazva!');
    });

    $('resetTheme').addEventListener('click', () => {
        localStorage.removeItem('userTheme');
        document.body.classList.remove('custom-theme');
        document.body.style.background = '';
        document.body.style.backgroundAttachment = '';
        Object.values(THEME_FIELDS).forEach((cssVariable) =>
            document.documentElement.style.removeProperty(cssVariable)
        );
        markActivePreset(null);
        fillThemeInputs(PRESET_THEMES['dark-purple']);
        updateThemePreview(PRESET_THEMES['dark-purple']);
        syncSettingsToCloud();
        showSuccess('🔄 Eredeti kinézet visszaállítva');
    });

    window.toggleThemeSection = function () {
        const isOpen = $('themeContent').classList.toggle('active');
        $('themeArrow').closest('.theme-accordion-header').classList.toggle('active', isOpen);
    };

    // ============================================================
    // GYORSBILLENTYŰK
    // ============================================================

    const HOTKEY_ACTIONS = {
        beer: () => openAddModal('beer'),
        drink: () => openAddModal('drink'),
        rec: () => openRecModal(),
        roulette: () => openRandomPickerModal(),
        support: () => openSupportModal()
    };
    const DEFAULT_HOTKEYS = { beer: 'b', drink: 'd', rec: 'r', roulette: 'g', support: 's' };
    const IGNORED_KEYS = ['Control', 'Alt', 'Shift', 'Meta', 'Tab', 'CapsLock'];

    let currentHotkeys = loadHotkeys();
    let capturingAction = null;

    function loadHotkeys() {
        try {
            return JSON.parse(localStorage.getItem('fabHotkeys')) || { ...DEFAULT_HOTKEYS };
        } catch {
            return { ...DEFAULT_HOTKEYS };
        }
    }

    function saveHotkeys() {
        localStorage.setItem('fabHotkeys', JSON.stringify(currentHotkeys));
        renderHotkeys();
    }

    // Jelvények a FAB menüben és a beállítások listájában
    function renderHotkeys() {
        Object.keys(HOTKEY_ACTIONS).forEach((action) => {
            const key = currentHotkeys[action] || '';
            const label = key.length === 1 ? key.toUpperCase() : key;
            const badge = document.querySelector(`.fab-option[data-action="${action}"] .hotkey-badge`);
            if (badge) {
                badge.textContent = label;
                badge.classList.toggle('visible', Boolean(key));
            }
            const display = $(`hotkey-display-${action}`);
            display.textContent = label || '—';
            display.classList.toggle('hotkey-empty', !key);
        });
    }

    function setCapturing(action) {
        capturingAction = action;
        document.querySelectorAll('.hotkey-capture-btn').forEach((button) => {
            const isCapturing = button.dataset.action === action;
            button.textContent = isCapturing ? '⌨️ Nyomj egy gombot...' : 'Módosítás';
            button.classList.toggle('capturing', isCapturing);
        });
    }

    window.startHotkeyCapture = setCapturing;
    window.clearHotkey = function (action) {
        currentHotkeys[action] = null;
        saveHotkeys();
    };
    window.resetHotkeys = function () {
        currentHotkeys = { ...DEFAULT_HOTKEYS };
        saveHotkeys();
    };
    window.toggleHotkeySection = function () {
        const content = $('hotkeyContent');
        const isOpen = content.style.display === 'block';
        content.style.display = isOpen ? 'none' : 'block';
        $('hotkeyArrow').textContent = isOpen ? '▼' : '▲';
    };

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (capturingAction) setCapturing(null);
            if ($('tutorialModal').classList.contains('active')) closeTutorialModal();
            return;
        }
        const key = e.key.toLowerCase();

        if (capturingAction) {
            if (IGNORED_KEYS.includes(e.key)) return;
            e.preventDefault();
            // Egy billentyű csak egy művelethez tartozhat
            Object.keys(currentHotkeys).forEach((action) => {
                if (currentHotkeys[action] === key) currentHotkeys[action] = null;
            });
            currentHotkeys[capturingAction] = key;
            saveHotkeys();
            setCapturing(null);
            return;
        }

        // Vendégként, gépelés közben és böngésző-kombinációknál (pl. Ctrl+R) nem működnek
        if (guestView.style.display !== 'none' || e.ctrlKey || e.metaKey || e.altKey) return;
        if (document.activeElement?.closest('input, textarea, select, [contenteditable]')) return;

        const action = Object.keys(HOTKEY_ACTIONS).find((id) => currentHotkeys[id] === key);
        if (!action) return;
        e.preventDefault();
        HOTKEY_ACTIONS[action]();
    });

    // ============================================================
    // IMPORT / EXPORT
    // ============================================================

    const UNRECOGNIZED_EXCEL =
        "Nem találtam felismerhető adatot az Excelben. Használj 'Sör neve' vagy 'Ital neve' oszlopokat.";

    // Excel export: munkalap → [fejléc, érték] oszlopok
    const scoreColumns = (percentageField) => [
        ['Külalak', (item) => item.look || 0],
        ['Illat', (item) => item.smell || 0],
        ['Íz', (item) => item.taste || 0],
        ['Alkohol %', (item) => item[percentageField] || 0],
        ['Összpontszám', (item) => item.totalScore || 0],
        ['Átlag', (item) => item.avg || 0],
        ['Jegyzet', (item) => item.notes || '']
    ];
    const EXPORT_COLUMNS = {
        beer: [
            ['Dátum', (beer) => formatDate(beer.date, '')],
            ['Sör neve', (beer) => beer.beerName || ''],
            ['Főzési hely', (beer) => beer.location || ''],
            ['Típus', (beer) => beer.type || ''],
            ...scoreColumns('beerPercentage')
        ],
        drink: [
            ['Dátum', (drink) => formatDate(drink.date, '')],
            ['Ital neve', (drink) => drink.drinkName || ''],
            ['Kategória', (drink) => drink.category || ''],
            ['Típus', (drink) => drink.type || ''],
            ['Hely', (drink) => drink.location || ''],
            ...scoreColumns('drinkPercentage')
        ]
    };

    const hasNothingToExport = () => currentUserBeers.length === 0 && currentUserDrinks.length === 0;

    // rows: { munkalap neve: sorok tömbje }
    function writeWorkbook(sheets, fileName) {
        const workbook = XLSX.utils.book_new();
        Object.entries(sheets).forEach(([sheetName, rows]) => {
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheetName);
        });
        XLSX.writeFile(workbook, fileName);
    }

    function exportAsJson(fileName) {
        const data = {
            version: '1.0',
            timestamp: new Date().toISOString(),
            user: getUserData()?.name || 'Ismeretlen',
            beers: currentUserBeers,
            drinks: currentUserDrinks
        };
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function exportAsExcel(fileName) {
        const toRows = (kind, items) => [
            EXPORT_COLUMNS[kind].map(([header]) => header),
            ...items.map((item) => EXPORT_COLUMNS[kind].map(([, getValue]) => getValue(item)))
        ];
        writeWorkbook(
            {
                ...(currentUserBeers.length && { Sörök: toRows('beer', currentUserBeers) }),
                ...(currentUserDrinks.length && { Italok: toRows('drink', currentUserDrinks) })
            },
            fileName
        );
    }

    window.openExportModal = function () {
        if (hasNothingToExport()) return showError('Nincs mit exportálni! Előbb tölts fel adatokat.');
        openModal('exportModal');
    };
    window.closeExportModal = () => closeModal('exportModal');
    closeOnBackdropClick('exportModal', closeExportModal);

    window.confirmExport = function (format) {
        closeExportModal();
        const fileName = `sor_tabla_backup_${new Date().toISOString().slice(0, 10)}.${format}`;
        // Rövid késleltetés, hogy látszódjon az ablak bezáródása
        setTimeout(() => {
            if (format === 'json') {
                exportAsJson(fileName);
                showSuccess('JSON biztonsági mentés letöltve! 📥');
            } else {
                exportAsExcel(fileName);
                showSuccess('Excel biztonsági mentés letöltve! 📊');
            }
        }, 300);
    };

    // Excel import: API mező → elfogadott oszlopnevek (kis- és nagybetű nem számít)
    const COMMON_IMPORT_COLUMNS = {
        location: ['Hely', 'Főzési hely', 'Location', 'Hol'],
        type: ['Típus', 'Type', 'Jelleg'],
        look: ['Külalak', 'Look', 'Megjelenés'],
        smell: ['Illat', 'Smell'],
        taste: ['Íz', 'Taste'],
        notes: ['Jegyzet', 'Notes', 'Megjegyzés'],
        date: ['Dátum', 'Date', 'Időpont']
    };
    const ABV_COLUMNS = ['Alkohol %', 'Alkohol', 'ABV', 'Százalék'];
    const IMPORT_COLUMNS = {
        beer: {
            ...COMMON_IMPORT_COLUMNS,
            beerName: ['Sör neve', 'Beer Name', 'Név', 'Sör'],
            beerPercentage: ABV_COLUMNS
        },
        drink: {
            ...COMMON_IMPORT_COLUMNS,
            drinkName: ['Ital neve', 'Drink Name', 'Név', 'Ital'],
            category: ['Kategória', 'Category', 'Fajta'],
            drinkPercentage: ABV_COLUMNS
        }
    };
    const NUMERIC_IMPORT_FIELDS = ['look', 'smell', 'taste', 'beerPercentage', 'drinkPercentage'];

    function mapImportedRow(row, kind) {
        const cells = Object.fromEntries(
            Object.entries(row).map(([header, value]) => [header.toLowerCase().trim(), value])
        );
        return Object.fromEntries(
            Object.entries(IMPORT_COLUMNS[kind]).map(([field, headers]) => {
                const header = headers.find((name) => cells[name.toLowerCase()] !== undefined);
                const value = header ? cells[header.toLowerCase()] : '';
                return [field, value || (NUMERIC_IMPORT_FIELDS.includes(field) ? 0 : value)];
            })
        );
    }

    async function readExcelFile(file) {
        const { SheetNames, Sheets } = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const rowsOf = (sheetName) => (sheetName ? XLSX.utils.sheet_to_json(Sheets[sheetName]) : []);
        const beerSheet = SheetNames.find((name) => /sör|beer/i.test(name));
        const drinkSheet = SheetNames.find((name) => /ital|drink/i.test(name));

        let beerRows = rowsOf(beerSheet);
        let drinkRows = rowsOf(drinkSheet);
        if (!beerSheet && !drinkSheet) {
            // Nincs felismerhető nevű munkalap: az elsőn az oszlopnevek döntenek
            const hasColumn = (row, word) => Object.keys(row).some((header) => header.toLowerCase().includes(word));
            const rows = rowsOf(SheetNames[0]);
            beerRows = rows.filter((row) => hasColumn(row, 'sör'));
            drinkRows = rows.filter((row) => !hasColumn(row, 'sör') && hasColumn(row, 'ital'));
        }
        if (beerRows.length === 0 && drinkRows.length === 0) throw new Error(UNRECOGNIZED_EXCEL);
        return {
            beers: beerRows.map((row) => mapImportedRow(row, 'beer')),
            drinks: drinkRows.map((row) => mapImportedRow(row, 'drink'))
        };
    }

    async function readJsonFile(file) {
        const { beers, drinks } = JSON.parse(await file.text());
        if (!beers && !drinks) throw new Error('Hibás JSON formátum!');
        return { beers: beers || [], drinks: drinks || [] };
    }

    window.handleImportFile = async function (input) {
        const file = input.files[0];
        if (!file) return;
        const isExcel = /\.xlsx?$/i.test(file.name);
        try {
            if (!isExcel && !/\.json$/i.test(file.name)) {
                showError('Nem támogatott fájlformátum! Csak .json vagy .xlsx.');
                return;
            }
            const { beers, drinks } = await (isExcel ? readExcelFile(file) : readJsonFile(file));
            const source = isExcel ? 'az Excelben' : 'a JSON-ben';
            const question = `Találtam ${beers.length} sört és ${drinks.length} italt ${source}.\nSzeretnéd importálni őket?`;
            if (confirm(question)) await importUserData(beers, drinks);
        } catch (error) {
            console.error('Hiba az importáláskor:', error);
            showError(`Hiba ${isExcel ? 'az Excel feldolgozásakor' : 'a JSON beolvasásakor'}: ${error.message}`);
        } finally {
            input.value = ''; // ugyanaz a fájl újra kiválasztható legyen
        }
    };

    async function importUserData(beers, drinks) {
        const button = document.querySelector('button[onclick*="importFileInput"]');
        const originalHtml = button.innerHTML;
        button.textContent = 'Feltöltés...';
        button.disabled = true;
        try {
            const result = await api('IMPORT_USER_DATA', { beers, drinks });
            showSuccess(result.message);
            await loadUserData();
            await loadUserDrinks();
        } catch (error) {
            handleApiError(error, 'Nem sikerült az importálás.');
        } finally {
            button.innerHTML = originalHtml;
            button.disabled = false;
        }
    }

    window.openTutorialModal = () => openModal('tutorialModal');
    window.closeTutorialModal = () => closeModal('tutorialModal');
    closeOnBackdropClick('tutorialModal', closeTutorialModal);

    window.downloadExcelTemplate = function () {
        const scores = ['Külalak', 'Illat', 'Íz', 'Alkohol %', 'Dátum', 'Jegyzet'];
        const beerNote = 'Ez csak egy példa sor, törölheted.';
        writeWorkbook(
            {
                Sörök: [
                    ['Sör neve', 'Típus', 'Hely', ...scores],
                    ['Minta Sör', 'IPA', 'Kocsma', 8, 7, 9, 6.5, '2024.01.01', beerNote]
                ],
                Italok: [
                    ['Ital neve', 'Kategória', 'Típus', 'Hely', ...scores],
                    ['Minta Whisky', 'Whisky', 'Rövid', 'Otthon', 9, 8, 10, 40, '2024.01.01', 'Példa adat.']
                ]
            },
            'Sor_Tabla_Sablon.xlsx'
        );
        showSuccess('Sablon letöltve! Töltsd ki és importáld vissza.');
        closeTutorialModal();
    };

    // ============================================================
    // PWA TELEPÍTÉS
    // ============================================================

    const installContainer = $('pwaInstallContainer');
    let deferredInstallPrompt = null;

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault(); // saját gombot mutatunk a beállításokban
        deferredInstallPrompt = e;
        installContainer.style.display = 'flex';
    });
    $('installPwaSettingsBtn').addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        const prompt = deferredInstallPrompt;
        deferredInstallPrompt = null; // csak egyszer használható
        prompt.prompt();
        const { outcome } = await prompt.userChoice;
        if (outcome === 'accepted') installContainer.style.display = 'none';
    });
    window.addEventListener('appinstalled', () => {
        installContainer.style.display = 'none';
        showSuccess('Az alkalmazás sikeresen telepítve! 🎉');
    });

    // ============================================================
    // ADMIN: HIBAJEGYEK ÉS MODERÁCIÓ
    // ============================================================

    const TICKET_STATUSES = {
        Új: { color: '#e74c3c', icon: '🔴' },
        Folyamatban: { color: '#f39c12', icon: '⏳' },
        Megoldva: { color: '#27ae60', icon: '✅' }
    };
    const UNKNOWN_STATUS = { color: '#3498db', icon: '🆕' };
    let allTickets = [];
    let ticketFilter = 'all';

    async function loadAdminTickets() {
        const grid = $('ticketsGrid');
        grid.innerHTML = '<div class="recap-spinner"></div>';
        try {
            allTickets = await api('GET_SUPPORT_TICKETS');
            renderTickets();
        } catch (error) {
            console.error('Hiba a jegyek betöltésekor:', error);
            grid.innerHTML = '<p class="no-results">Hiba történt a jegyek betöltésekor.</p>';
        }
    }
    window.loadAdminTickets = loadAdminTickets;

    window.filterTickets = function (status) {
        ticketFilter = status;
        document.querySelectorAll('.filter-chip').forEach((chip) => {
            chip.classList.toggle('active', chip.dataset.status === status);
        });
        renderTickets();
    };

    function renderTickets() {
        $('ticketsGrid').innerHTML =
            allTickets
                .filter((ticket) => ticketFilter === 'all' || ticket.status === ticketFilter)
                .map(ticketHtml)
                .join('') || '<p class="no-results">Nincs megjeleníthető hibajegy. 🎉</p>';
    }

    function ticketHtml(ticket) {
        const { color, icon } = TICKET_STATUSES[ticket.status] || UNKNOWN_STATUS;
        const email = escapeHtml(ticket.email);
        const replySubject = encodeURIComponent(`Válasz: ${ticket.subject}`);
        return `
            <div class="ticket-card" style="border-left: 4px solid ${color};">
                <div class="ticket-header">
                    <span class="ticket-id">#${ticket.originalIndex}</span>
                    <span class="ticket-date">${escapeHtml(ticket.date)}</span>
                    <div class="ticket-status-badge" style="background: ${color}20; color: ${color}; border: 1px solid ${color};">
                        ${icon} ${escapeHtml(ticket.status)}
                    </div>
                </div>
                <div class="ticket-body">
                    <h4 class="ticket-subject">${escapeHtml(ticket.subject)}</h4>
                    <div class="ticket-sender">
                        👤 <strong>${escapeHtml(ticket.name)}</strong> &lt;<a href="mailto:${email}" style="color:#aaa;">${email}</a>&gt;
                    </div>
                    <div class="ticket-message">${escapeHtml(ticket.message).replace(/\n/g, '<br>')}</div>
                </div>
                <div class="ticket-actions">
                    <select class="ticket-status-select" onchange="updateTicketStatus(${ticket.originalIndex}, this.value)">
                        <option value="" disabled selected>Státusz módosítása...</option>
                        <option value="Új">🔴 Vissza: Új</option>
                        <option value="Folyamatban">⏳ Folyamatban</option>
                        <option value="Megoldva">✅ Kész (Megoldva)</option>
                    </select>
                    <a href="mailto:${email}?subject=${replySubject}" class="ticket-reply-btn">✉️ Válasz</a>
                </div>
            </div>`;
    }

    window.updateTicketStatus = async function (originalIndex, newStatus) {
        try {
            await api('UPDATE_TICKET_STATUS', { originalIndex, newStatus });
            showSuccess(`Státusz frissítve: ${newStatus}`);
            const ticket = allTickets.find((item) => item.originalIndex === originalIndex);
            if (ticket) ticket.status = newStatus;
        } catch (error) {
            console.error('Hiba a jegy mentésekor:', error);
            showError(error.message || 'Hiba a mentéskor.');
        }
        renderTickets();
    };

    // --- Bejelentett tartalmak ---
    async function loadModerationTasks() {
        const list = $('moderationList');
        list.innerHTML = '<div class="recap-spinner"></div>';
        try {
            const reports = await api('GET_MODERATION_TASKS');
            list.innerHTML = reports.map(reportHtml).join('') || '<p class="no-results">Nincs nyitott jelentés. 🕊️</p>';
        } catch (error) {
            console.error('Hiba a jelentések betöltésekor:', error);
            list.innerHTML = '<p class="error">Hiba a betöltéskor.</p>';
        }
    }
    window.loadModerationTasks = loadModerationTasks;

    const reportHtml = (report) => `
        <div class="ticket-card" id="report-card-${report.index}" style="border-left: 4px solid #e74c3c;">
            <div class="ticket-header">
                <span>${escapeHtml(report.date)}</span>
                <span style="color: #e74c3c; font-weight:bold;">${escapeHtml(report.type)}</span>
            </div>
            <div class="ticket-body">
                <h4 style="color:white;">${escapeHtml(report.reportedUser)}</h4>
                <p style="color:#aaa; font-style:italic;">"${escapeHtml(report.content)}"</p>
                <p style="color:#f39c12; margin-top:5px;">Ok: <strong>${escapeHtml(report.reason)}</strong></p>
            </div>
            <div class="ticket-actions" style="margin-top:10px; border-top:1px solid #444; padding-top:10px;">
                <button class="delete-btn-mini" style="background:#555;" onclick="dismissReport(${report.index})">Elvetés</button>
                <button class="delete-btn-mini" style="background:#e74c3c;" onclick="warnUser(${toJsArg(report.reportedUser)}, ${report.index})">⚠️ Figyelmeztetés</button>
            </div>
        </div>`;

    // Jelentés lezárása: a kártya elhalványul, siker esetén eltűnik
    async function resolveReport(reportIndex, action, payload) {
        const card = $(`report-card-${reportIndex}`);
        if (card) card.style.opacity = '0.3';
        try {
            const result = await api(action, payload);
            card?.remove();
            if ($('moderationList').children.length === 0) {
                $('moderationList').innerHTML = '<p class="no-results">Nincs több jelentés. 🕊️</p>';
            }
            return result;
        } catch (error) {
            if (card) card.style.opacity = '1';
            console.error('Hiba a jelentés lezárásakor:', error);
            showError(error.message || 'Hiba történt.');
            return null;
        }
    }

    window.dismissReport = async function (reportIndex) {
        if (!confirm('Biztosan elveted a jelentést?')) return;
        const result = await resolveReport(reportIndex, 'UPDATE_TICKET_STATUS', {
            originalIndex: reportIndex,
            newStatus: 'Lezárva (Elvetve)'
        });
        if (result) showSuccess('Jelentés elvetve.');
    };

    window.warnUser = async function (targetEmail, reportIndex) {
        if (!confirm(`Biztosan figyelmeztetést adsz neki: ${targetEmail}?`)) return;
        const result = await resolveReport(reportIndex, 'WARN_USER', { targetEmail, reportIndex });
        if (result) alert(result.message);
    };

    // --- Rejtett admin belépés: 5 gyors kattintás a sörre ---
    const closeAdminModal = () => closeModal('adminModal');
    let secretClicks = 0;
    let secretClickTimer;

    $('secretAdminTrigger').addEventListener('click', (e) => {
        if (!isCursorActive()) createBeerBubbles(e.clientX, e.clientY); // aktív kurzornál már a globális figyelő buborékol
        clearTimeout(secretClickTimer);
        if (++secretClicks >= 5) {
            secretClicks = 0;
            openModal('adminModal');
            return;
        }
        secretClickTimer = setTimeout(() => (secretClicks = 0), 1000);
    });
    $('modalClose').addEventListener('click', closeAdminModal);
    closeOnBackdropClick('adminModal', closeAdminModal);

    // ============================================================
    // INDÍTÁS: ESEMÉNYKEZELŐK EGYSZERI BEKÖTÉSE
    // ============================================================

    Object.entries({
        adminForm: handleAdminLogin,
        loginForm: handleGuestLogin,
        verify2FALoginForm: handle2FALogin,
        registerForm: handleGuestRegister,
        forgotPasswordForm: handleForgotPassword,
        changePasswordForm: handleChangePassword,
        submitIdeaForm: handleIdeaSubmit
    }).forEach(([formId, handler]) => $(formId).addEventListener('submit', handler));

    $('logoutBtn').addEventListener('click', switchToGuestView);
    $('userLogoutBtn').addEventListener('click', switchToGuestView);
    $('refreshBtn').addEventListener('click', loadAdminData);
    $('deleteUserBtn').addEventListener('click', openDeleteAccountModal);
    $('statsScopeFilter').addEventListener('change', updateMyStatistics);

    initTabs(userView);
    initTabs(adminView);
    Object.keys(COLLECTIONS).forEach((kind) => {
        initAddForm(kind);
        initEditForm(kind);
        initTableSorting(kind);
        initUserSearch(kind);
    });
    initUserRecap();
    initAdminRecap();
    initAdminSearch();
    initAdminStatTabs();

    renderHotkeys();
    loadThemeFromStorage();
});
