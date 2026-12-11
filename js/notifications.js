/**
 * ============================================================================
 * NOTIFICATIONS.JS — Real-time Notifications System v3.0
 * Push notifications · In-app alerts · Email hooks · Badge updates
 * ============================================================================
 */
(function () {
    'use strict';

    let _notifListener = null;

    const NotificationsManager = {

        // ── Start Listener ────────────────────────────────────────────────────
        startListener(userId) {
            if (_notifListener) _notifListener();

            let query = window.db.collection(COLLECTIONS.NOTIFICATIONS)
                .where('userId', '==', userId)
                .orderBy('createdAt', 'desc')
                .limit(30);

            _notifListener = query.onSnapshot(snap => {
                const unread = snap.docs.filter(d => !d.data().read).length;
                this._updateBadge(unread);
                this._renderDropdown(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            }, err => {
                if (err.code === 'failed-precondition') {
                    // Fallback without ordering
                    window.db.collection(COLLECTIONS.NOTIFICATIONS)
                        .where('userId', '==', userId).limit(20).get()
                        .then(snap => {
                            const unread = snap.docs.filter(d => !d.data().read).length;
                            this._updateBadge(unread);
                            this._renderDropdown(snap.docs.map(d => ({ id: d.id, ...d.data() })));
                        }).catch(() => {});
                }
            });
        },

        stopListener() {
            if (_notifListener) { _notifListener(); _notifListener = null; }
        },

        _updateBadge(count) {
            document.querySelectorAll('[data-notif-count]').forEach(el => {
                el.textContent = count > 99 ? '99+' : count;
                el.classList.toggle('hidden', count === 0);
            });
        },

        _renderDropdown(notifications) {
            const list = document.getElementById('notifList');
            if (!list) return;

            const isAr = AppState.language !== 'en';

            if (!notifications || notifications.length === 0) {
                list.innerHTML = `
                <div class="text-center py-10">
                  <i class="fa-regular fa-bell text-gray-200 text-4xl mb-3"></i>
                  <p class="text-gray-400 text-sm">${isAr ? 'لا توجد إشعارات' : 'No notifications'}</p>
                </div>`;
                return;
            }

            list.innerHTML = notifications.map(n => {
                const iconMap = {
                    new_order:           { icon: 'fa-bag-shopping',       bg: 'bg-green-100',  color: 'text-green-600'  },
                    new_request:         { icon: 'fa-paper-plane',        bg: 'bg-navy-100',  color: 'text-navy-600'  },
                    buyer_instructions:  { icon: 'fa-paper-plane',       bg: 'bg-blue-100',   color: 'text-blue-600'   },
                    payment_received: { icon: 'fa-circle-dollar-to-slot', bg: 'bg-blue-100', color: 'text-blue-600'  },
                    delivery:         { icon: 'fa-box-open',            bg: 'bg-purple-100', color: 'text-purple-600' },
                    dispute:          { icon: 'fa-triangle-exclamation', bg: 'bg-red-100',   color: 'text-red-600'   },
                    review:           { icon: 'fa-star',                bg: 'bg-yellow-100', color: 'text-yellow-600' },
                    message:          { icon: 'fa-message',             bg: 'bg-navy-100',  color: 'text-navy-600' },
                    moderation:       { icon: 'fa-shield-halved',       bg: 'bg-red-100',    color: 'text-red-600'   },
                    default:          { icon: 'fa-bell',                bg: 'bg-gray-100',   color: 'text-gray-600'  },
                };
                const style = iconMap[n.type] || iconMap.default;

                return `
                <div class="flex gap-3 px-4 py-3 hover:bg-gray-50 transition cursor-pointer ${n.read ? 'opacity-70' : ''}"
                  data-on-click="NotificationsManager.markRead(${escapeHtml(JSON.stringify(String(n.id)))},${escapeHtml(JSON.stringify(String(n.orderId || '')))})">
                  <div class="w-9 h-9 ${style.bg} rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5">
                    <i class="fa-solid ${style.icon} ${style.color} text-sm"></i>
                  </div>
                  <div class="flex-1 min-w-0">
                    <p class="text-sm font-bold text-gray-900 leading-snug">${escapeHtml((!isAr && n.titleEn) || n.title || '')}</p>
                    <p class="text-xs text-gray-500 mt-0.5 leading-relaxed whitespace-pre-line">${escapeHtml((!isAr && n.messageEn) || n.message || '')}</p>
                    <p class="text-xs text-gray-400 mt-1">${formatTimeAgo(n.createdAt)}</p>
                  </div>
                  ${!n.read ? '<div class="w-2 h-2 bg-navy-500 rounded-full flex-shrink-0 mt-2"></div>' : ''}
                </div>`;
            }).join('');
        },

        async markRead(notifId, orderId) {
            try {
                await window.db.collection(COLLECTIONS.NOTIFICATIONS).doc(notifId).update({ read: true });
                // Close dropdown
                document.getElementById('notifDropdown')?.classList.add('hidden');
                // Navigate if there's an order
                if (orderId && orderId !== 'undefined') openWorkspace(orderId);
            } catch (_) {}
        },

        async markAllRead() {
            const user = AppState.currentUser;
            if (!user) return;
            try {
                const snap = await window.db.collection(COLLECTIONS.NOTIFICATIONS)
                    .where('userId', '==', user.uid).where('read', '==', false).get();
                const batch = window.db.batch();
                snap.docs.forEach(d => batch.update(d.ref, { read: true }));
                await batch.commit();
                showToast(AppState.language === 'en' ? 'All marked as read' : 'تم تحديد الكل كمقروء', 'success');
            } catch (_) {}
        },

        // ⚠️ REMOVED (found in audit): a generic send(userId, type, ...) helper
        // that was never called anywhere in the codebase (confirmed by search)
        // — dead code. It also would have silently failed under the tightened
        // notifications create rule (firestore.rules), since that rule now
        // requires a specific orderId + type + sender/target relationship for
        // every cross-user notification instead of trusting an arbitrary
        // (userId, type) pair. If a genuine need for a generic cross-user
        // notification helper comes up again, it should call a server
        // endpoint (service-account write) rather than write to Firestore
        // directly from the browser.

        // ── Browser Push Notification ─────────────────────────────────────────
        async requestPushPermission() {
            if (!('Notification' in window)) return false;
            if (Notification.permission === 'granted') return true;
            const perm = await Notification.requestPermission();
            return perm === 'granted';
        },

        showBrowserNotif(title, body, icon = '/favicon.ico') {
            if (Notification.permission !== 'granted') return;
            if (document.visibilityState === 'visible') return; // Only when tab is hidden
            new Notification(title, { body, icon });
        },
    };

    // ── Override markAllNotifsRead global ────────────────────────────────────
    window.markAllNotifsRead = () => NotificationsManager.markAllRead();

    // Auto-start: listen for auth so in-app notifications actually work.
    NotificationsManager.init = function () {
        if (this._authBound) return;
        this._authBound = true;
        const bind = () => {
            if (!window.auth || typeof window.auth.onAuthStateChanged !== 'function') return false;
            window.auth.onAuthStateChanged((user) => {
                if (user) { this.startListener(user.uid); }
                else { this.stopListener(); this._updateBadge(0); }
            });
            return true;
        };
        if (!bind()) {
            let tries = 0;
            const t = setInterval(() => { tries++; if (bind() || tries > 40) clearInterval(t); }, 250);
        }
    };

    window.NotificationsManager = NotificationsManager;
    NotificationsManager.init();
    console.log('âœ… NotificationsManager loaded');
})();