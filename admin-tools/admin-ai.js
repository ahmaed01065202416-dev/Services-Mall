/* admin-tools/admin-ai.js — admin only. Served by /api/admin-tool after the server verified the admin; never part of a public page. */
(function () {
        // ── Admin AI Module ──────────────────────────────────────────────────
        window.AdminAI = (function() {
          var self = {
            _activeTab: 'posts',

            // ── Admin token fetch helper ────────────────────────────────────
            _fetchAI: async function(body) {
              // The ADMIN_SECRET header is optional — Function skips the check if ADMIN_SECRET env is not set
              var headers = { 'Content-Type': 'application/json' };
              // Send the real Firebase ID token — the server verifies it and checks
              // the account is an admin (a bare uid is public and is NOT accepted).
              try {
                if (window.auth && window.auth.currentUser) {
                  headers['Authorization'] = 'Bearer ' + (await window.auth.currentUser.getIdToken());
                }
              } catch (e) { console.warn('[AdminAI] could not get ID token', e); }
              var res = await fetch('/api/ai-generate', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(body),
              });
              return res.json();
            },

            tab: function(name, btn) {
              ['posts','ai','seo'].forEach(function(t) {
                var panel = document.getElementById('admin-tab-'+t);
                var b     = document.getElementById('tab-'+t+'-btn');
                if (panel) panel.classList.toggle('hidden', t !== name);
                if (b) {
                  b.classList.toggle('bg-navy-600',   t === name);
                  b.classList.toggle('text-white',     t === name);
                  b.classList.toggle('shadow-glow',    t === name);
                  b.classList.toggle('bg-white',       t !== name);
                  b.classList.toggle('text-gray-600',  t !== name);
                  b.classList.toggle('border',         t !== name);
                  b.classList.toggle('border-gray-200',t !== name);
                }
              });
              self._activeTab = name;
              if (name === 'posts') self.loadPosts();
              if (name === 'ai')    self.loadTopics();
              if (name === 'seo')   self.renderSEOChecklist();
            },

            loadPosts: async function() {
              if (!window.db) return;
              var tbody = document.getElementById('admin-posts-tbody');
              var label = document.getElementById('posts-count-label');
              if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-gray-400"><i class="fa-solid fa-spinner fa-spin"></i> جاري التحميل...</td></tr>';
              try {
                var snap = await window.db.collection('blog_posts').orderBy('createdAt','desc').limit(60).get();
                var all  = snap.docs.map(function(d){ return Object.assign({id:d.id}, d.data()); });
                var statPosts = document.getElementById('stat-posts');
                var statAi    = document.getElementById('stat-ai');
                var statViews = document.getElementById('stat-views');
                var statPub   = document.getElementById('stat-pub');
                if (statPosts) statPosts.textContent = all.length;
                if (statAi)    statAi.textContent    = all.filter(function(p){ return p.aiGenerated; }).length;
                if (statViews) statViews.textContent = all.reduce(function(s,p){ return s+(p.views||0); },0).toLocaleString('ar-EG');
                if (statPub)   statPub.textContent   = all.filter(function(p){ return p.published; }).length;
                if (label) label.textContent = all.length + ' مقال';
                if (!tbody) return;
                if (all.length === 0) {
                  tbody.innerHTML = '<tr><td colspan="5" class="text-center py-12 text-gray-400">لا توجد مقالات — ولّد أول مقال من تبويب AI</td></tr>';
                  return;
                }
                // rows built via DOM
                all.forEach(function(p) {
                  var pubClass = p.published
                    ? 'bg-green-100 text-green-700 hover:bg-red-100 hover:text-red-600'
                    : 'bg-gray-100 text-gray-600 hover:bg-green-100 hover:text-green-700';
                  var pubLabel = p.published ? '✅ منشور' : '⏸ موقوف';
                  var safeTitle = (p.title||'').slice(0,20).replace(/'/g,'');
                  // Use data attributes to avoid quote nesting issues
                  var tr = document.createElement('tr');
                  tr.className = 'hover:bg-gray-50 transition border-b border-gray-50';
                  tr.innerHTML = '<td class="px-4 py-3 max-w-xs"><p class="font-bold text-gray-900 text-sm truncate">' + (p.title||'') + '</p><p class="text-xs text-gray-400 font-mono">' + (p.slug||'').slice(0,28) + '</p></td>'
                    + '<td class="px-4 py-3 hidden sm:table-cell"><span class="bg-navy-100 text-navy-700 text-xs font-bold px-2 py-0.5 rounded-full">' + (p.category||'').replace(/-/g,' ') + '</span></td>'
                    + '<td class="px-4 py-3"><button data-id="' + p.id + '" data-pub="' + (!p.published) + '" data-title="' + safeTitle + '" class="admin-toggle-pub text-xs font-bold px-3 py-1 rounded-full transition ' + pubClass + '">' + pubLabel + '</button></td>'
                    + '<td class="px-4 py-3 hidden md:table-cell text-gray-500 font-mono text-sm">' + ((p.views||0).toLocaleString()) + '</td>'
                    + '<td class="px-4 py-3"><div class="flex gap-2"><a href="/blog/' + p.slug + '" target="_blank" rel="noopener noreferrer" class="w-8 h-8 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center hover:bg-blue-100 transition" title="عرض"><i class="fa-solid fa-eye text-xs"></i></a>'
                    + '<button data-del-id="' + p.id + '" class="admin-del-post w-8 h-8 bg-red-50 text-red-500 rounded-lg flex items-center justify-center hover:bg-red-100 transition" title="حذف"><i class="fa-solid fa-trash text-xs"></i></button></div></td>';
                  tbody.appendChild(tr);
                });
                // Event delegation for toggle/delete buttons
                tbody.addEventListener('click', function(e) {
                  var toggleBtn = e.target.closest('.admin-toggle-pub');
                  var deleteBtn = e.target.closest('.admin-del-post');
                  if (toggleBtn) {
                    window.AdminAI.togglePublish(toggleBtn.dataset.id, toggleBtn.dataset.pub === 'true', toggleBtn.dataset.title);
                  }
                  if (deleteBtn) {
                    window.AdminAI.deletePost(deleteBtn.dataset.delId);
                  }
                });
              } catch(err) {
                if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-red-400">خطأ: '+err.message+'</td></tr>';
              }
            },

            togglePublish: async function(id, newVal, title) {
              try {
                await window.db.collection('blog_posts').doc(id).update({
                  published: newVal,
                  updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
                showToast((newVal ? '✅ تم نشر ' : '⏸ تم إيقاف ') + '"' + title + '"', newVal ? 'success' : 'info');
                self.loadPosts();
              } catch(e) { showToast('خطأ: ' + e.message, 'error'); }
            },

            deletePost: async function(id) {
              if (!confirm('حذف هذا المقال نهائياً؟')) return;
              try {
                await window.db.collection('blog_posts').doc(id).delete();
                showToast('🗑️ تم حذف المقال', 'success');
                self.loadPosts();
              } catch(e) { showToast('خطأ: ' + e.message, 'error'); }
            },

            loadTopics: async function() {
              var container = document.getElementById('topics-bank');
              if (!container) return;
              try {
                var data   = await self._fetchAI({action:'topics'});
                var topics = data.topics || [];
                var frag = document.createDocumentFragment();
                topics.forEach(function(t) {
                  var btn = document.createElement('button');
                  btn.className = 'text-xs bg-gray-100 hover:bg-navy-100 hover:text-navy-700 text-gray-600 px-3 py-1.5 rounded-full font-medium transition cursor-pointer border border-transparent hover:border-navy-300';
                  btn.textContent = t;
                  btn.addEventListener('click', function() {
                    var inp = document.getElementById('ai-topic-input');
                    if (inp) inp.value = t;
                  });
                  frag.appendChild(btn);
                });
                container.innerHTML = '';
                container.appendChild(frag);
              } catch(e) {
                container.innerHTML = '<p class="text-xs text-gray-400">أضف GEMINI_API_KEY في Cloudflare Pages Environment Variables</p>';
              }
            },

            generate: async function() {
              // ── Admin-only guard ──────────────────────────────────────────
              if (!AppState.currentUser || AppState.currentUser.role !== 'admin') {
                showToast('🚫 ' + (AppState.language !== 'en' ? 'توليد المقالات للمسؤولين فقط' : 'Article generation is admin-only'), 'error');
                return;
              }
              var btn     = document.getElementById('ai-gen-btn');
              var btnText = document.getElementById('ai-gen-btn-text');
              var result  = document.getElementById('ai-result');
              var topicEl = document.getElementById('ai-topic-input');
              var countEl = document.getElementById('ai-count-select');
              var topic   = topicEl ? topicEl.value.trim() : '';
              var count   = countEl ? parseInt(countEl.value) || 1 : 1;
              if (btn) btn.disabled = true;
              if (btnText) btnText.textContent = 'جاري التوليد...';
              if (result) {
                result.classList.remove('hidden');
                result.className = 'rounded-xl p-4 text-sm font-medium bg-yellow-50 border border-yellow-200 text-yellow-800';
                result.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>يتم توليد المقال... قد يستغرق 20-40 ثانية';
              }
              try {
                var body = topic ? {action:'generate', topic:topic} : {action:'bulk', count:count};
                var data = await self._fetchAI(body);
                if (data.success) {
                  var n = (data.results && data.results.length) || 1;
                  if (result) {
                    result.className = 'rounded-xl p-4 text-sm font-medium bg-green-50 border border-green-200 text-green-800';
                    result.innerHTML = '✅ تم توليد ' + n + ' مقال بنجاح! سيظهر في قائمة المقالات.';
                  }
                  self.loadPosts();
                  if (window.trackEvent) trackEvent('ai_generate', 'admin', 'count_' + n);
                } else {
                  if (result) {
                    result.className = 'rounded-xl p-4 text-sm font-medium bg-red-50 border border-red-200 text-red-700';
                    result.innerHTML = '❌ خطأ: ' + (data.error || 'مجهول') + '<br><small>تأكد من إضافة GEMINI_API_KEY في Cloudflare Pages Environment Variables</small>';
                  }
                }
              } catch(e) {
                if (result) {
                  result.className = 'rounded-xl p-4 text-sm font-medium bg-red-50 border border-red-200 text-red-700';
                  result.innerHTML = '❌ ' + e.message;
                }
              } finally {
                if (btn) btn.disabled = false;
                if (btnText) btnText.textContent = 'ابدأ التوليد';
              }
            },

            generateOne: async function() {
              // ── Admin-only guard ──────────────────────────────────────────
              if (!AppState.currentUser || AppState.currentUser.role !== 'admin') {
                showToast('🚫 ' + (AppState.language !== 'en' ? 'توليد المقالات للمسؤولين فقط' : 'Article generation is admin-only'), 'error');
                return;
              }
              var btn = document.getElementById('admin-gen-btn');
              if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري التوليد...'; }
              try {
                var data = await self._fetchAI({action:'generate'});
                if (data.success) {
                  showToast('✅ تم توليد: ' + (data.title||'').slice(0,40) + '…', 'success');
                  self.loadPosts();
                } else {
                  showToast('❌ ' + (data.error||'خطأ'), 'error');
                }
              } catch(e) {
                showToast('❌ ' + e.message, 'error');
              } finally {
                if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> توليد مقال AI الآن'; }
              }
            },

            renderSEOChecklist: function() {
              var el = document.getElementById('seo-checklist');
              if (!el) return;
              var checks = [
                {done:true,  label:'Google Site Verification مضاف'},
                {done:true,  label:'Sitemap.xml ثابت موجود'},
                {done:true,  label:'Sitemap ديناميكي من Firestore'},
                {done:true,  label:'robots.txt محسن'},
                {done:true,  label:'Meta tags ديناميكية لكل مقال'},
                {done:true,  label:'Open Graph + Twitter Cards'},
                {done:true,  label:'JSON-LD Structured Data'},
                {done:true,  label:'توليد محتوى تلقائي يومي'},
                {done:true,  label:'نظام مدونة ديناميكي من Firestore'},
                {done:false, label:'أضف GEMINI_API_KEY في Cloudflare Env Vars'},
                {done:false, label:'أضف UNSPLASH_ACCESS_KEY للصور'},
                {done:false, label:'ربط Google Analytics'},
                {done:false, label:'تقديم طلب Google AdSense'}
              ];
              var html = '';
              checks.forEach(function(c) {
                var iconClass = c.done ? 'fa-circle-check text-green-500' : 'fa-circle-xmark text-red-400';
                var textClass = c.done ? 'text-gray-700' : 'text-gray-400';
                html += '<div class="flex items-start gap-3 py-2 border-b border-gray-50 last:border-0">'
                  + '<i class="fa-solid '+iconClass+' mt-0.5 flex-shrink-0"></i>'
                  + '<span class="text-sm '+textClass+'">'+c.label+'</span></div>';
              });
              el.innerHTML = html;
            }
          };
          return self;
        })();
})();
