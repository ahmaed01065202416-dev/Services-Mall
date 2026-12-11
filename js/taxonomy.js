/* ============================================================================
 * js/taxonomy.js — one big, two-level category system (main category → sub-category)
 *   window.Taxonomy.products()   → main categories for PRODUCTS  [{value,label,icon,subs:[{value,label}]}]
 *   window.Taxonomy.services()   → main categories for SERVICES  (same shape; "digital" ones first)
 *   window.Taxonomy.subsOf(kind, mainValue) / labelOf(kind, main, sub)
 * Main values that already existed (clothing, electronics, home, beauty, food, accessories, digital, other, design,
 * programming, marketing, writing, video, seo, audio, data) are KEPT, so old listings and filters keep working.
 * A listing stores `category` (main) + `subCategory` (optional).
 * ========================================================================== */
(function () {
    'use strict';
    // Public-facing exclusions (kept OUT of every public list/filter; the Firestore documents themselves are untouched).
    // Mirror of functions/_shared/hidden.js — keep the two lists identical.
    var HIDDEN_MAIN = ['seo', 'video'];
    var HIDDEN_SUB = ['3d', 'ai-assets', 'translation', 'subtitles'];
    function isHiddenListing(d) {
        if (!d) return false;
        var c = String(d.category || '').trim(), s = String(d.subCategory || '').trim();
        return HIDDEN_MAIN.indexOf(c) >= 0 || (s && HIDDEN_SUB.indexOf(s) >= 0 && (c === 'digital' || c === 'writing' || c === 'video'));
    }

    // [value, ar, en, icon, [[subValue, ar, en], ...]]
    var PRODUCT = [
        ['clothing', 'ملابس وأزياء', 'Fashion', 'fa-shirt', [['men', 'ملابس رجالي', "Men's"], ['women', 'ملابس حريمي', "Women's"], ['kids', 'ملابس أطفال', "Kids'"], ['shoes', 'أحذية', 'Shoes'], ['bags', 'شنط', 'Bags'], ['sports-wear', 'ملابس رياضية', 'Sportswear'], ['underwear', 'ملابس داخلية ونوم', 'Underwear & sleepwear'], ['abaya', 'عبايات وحجاب', 'Abayas & hijab'], ['uniform', 'يونيفورم وملابس عمل', 'Uniforms']]],
        ['electronics', 'إلكترونيات', 'Electronics', 'fa-mobile-screen', [['mobiles', 'موبايلات', 'Mobiles'], ['tablets', 'تابلت', 'Tablets'], ['laptops', 'لابتوب', 'Laptops'], ['computers', 'كمبيوتر ومكوناته', 'Computers & parts'], ['accessories-el', 'إكسسوارات موبايل وكمبيوتر', 'Phone & PC accessories'], ['audio', 'سماعات وصوتيات', 'Audio'], ['cameras', 'كاميرات وتصوير', 'Cameras'], ['gaming', 'ألعاب فيديو وأجهزتها', 'Gaming'], ['tv', 'شاشات وتليفزيون', 'TV & screens'], ['smart', 'أجهزة ذكية وساعات', 'Smart devices'], ['network', 'شبكات وراوترات', 'Networking'], ['power', 'شواحن وباور بانك', 'Chargers & power banks'], ['security-cam', 'كاميرات مراقبة', 'CCTV']]],
        ['appliances', 'أجهزة منزلية', 'Appliances', 'fa-blender', [['kitchen-app', 'أجهزة مطبخ', 'Kitchen'], ['laundry', 'غسالات ومكاوي', 'Laundry & irons'], ['cooling', 'تكييف ومراوح', 'Cooling'], ['heating', 'سخانات وتدفئة', 'Heating'], ['cleaning-app', 'مكانس وتنظيف', 'Cleaning'], ['small-app', 'أجهزة صغيرة', 'Small appliances']]],
        ['home', 'المنزل والأثاث', 'Home & furniture', 'fa-house', [['furniture', 'أثاث', 'Furniture'], ['bedding', 'مفروشات وبياضات', 'Bedding'], ['kitchenware', 'أدوات مطبخ وسفرة', 'Kitchenware'], ['decor', 'ديكور وإضاءة', 'Decor & lighting'], ['cleaning', 'منظفات ومستلزمات تنظيف', 'Cleaning supplies'], ['storage', 'تنظيم وتخزين', 'Storage'], ['curtains', 'ستائر وسجاد', 'Curtains & rugs'], ['bathroom', 'مستلزمات حمام', 'Bathroom']]],
        ['beauty', 'جمال وعناية شخصية', 'Beauty & care', 'fa-spa', [['makeup', 'مكياج', 'Makeup'], ['skincare', 'عناية بالبشرة', 'Skincare'], ['haircare', 'عناية بالشعر', 'Haircare'], ['perfume', 'عطور', 'Perfumes'], ['bodycare', 'عناية بالجسم', 'Body care'], ['men-care', 'عناية بالرجال', "Men's grooming"], ['nails', 'أظافر', 'Nails'], ['tools-beauty', 'أدوات تجميل وأجهزة', 'Beauty tools']]],
        ['health', 'صحة ومكملات', 'Health', 'fa-heart-pulse', [['supplements', 'مكملات غذائية', 'Supplements'], ['medical-eq', 'أجهزة ومستلزمات طبية', 'Medical equipment'], ['first-aid', 'إسعافات أولية', 'First aid'], ['fitness-nutrition', 'تغذية رياضية', 'Sports nutrition'], ['herbal', 'أعشاب ومنتجات طبيعية', 'Herbal & natural'], ['optics', 'نظارات طبية وعدسات', 'Optics']]],
        ['food', 'أطعمة ومشروبات', 'Food & drinks', 'fa-utensils', [['groceries', 'بقالة', 'Groceries'], ['sweets', 'حلويات وشيكولاتة', 'Sweets'], ['bakery', 'مخبوزات ومعجنات', 'Bakery'], ['home-cooked', 'أكل بيتي', 'Home-cooked'], ['coffee-tea', 'قهوة وشاي', 'Coffee & tea'], ['spices', 'بهارات وعطارة', 'Spices'], ['dairy', 'ألبان وأجبان', 'Dairy'], ['meat-fish', 'لحوم ودواجن وأسماك', 'Meat & fish'], ['fruits-veg', 'خضار وفاكهة', 'Fruits & vegetables'], ['organic', 'أطعمة عضوية وصحية', 'Organic'], ['honey-oils', 'عسل وزيوت', 'Honey & oils'], ['drinks', 'مشروبات وعصائر', 'Drinks']]],
        ['baby', 'أطفال ومستلزمات الأم', 'Baby & kids', 'fa-baby', [['baby-care', 'عناية بالطفل', 'Baby care'], ['baby-gear', 'عربات ومقاعد', 'Strollers & seats'], ['feeding', 'رضاعة وتغذية', 'Feeding'], ['diapers', 'حفاضات', 'Diapers'], ['baby-clothes', 'ملابس مواليد', 'Newborn clothes'], ['maternity', 'مستلزمات الحمل والولادة', 'Maternity']]],
        ['toys', 'ألعاب وهدايا', 'Toys & gifts', 'fa-puzzle-piece', [['toys-kids', 'ألعاب أطفال', 'Kids toys'], ['educational', 'ألعاب تعليمية', 'Educational toys'], ['board-games', 'ألعاب لوحية وذكاء', 'Board games'], ['gifts', 'هدايا وتغليف', 'Gifts & wrapping'], ['party', 'مستلزمات حفلات', 'Party supplies'], ['collectibles', 'مقتنيات', 'Collectibles']]],
        ['sports', 'رياضة وترفيه', 'Sports & outdoors', 'fa-dumbbell', [['gym', 'أجهزة وأدوات جيم', 'Gym equipment'], ['team-sports', 'رياضات جماعية', 'Team sports'], ['cycling', 'دراجات', 'Cycling'], ['camping', 'رحلات وتخييم', 'Camping'], ['fishing', 'صيد', 'Fishing'], ['swimming', 'سباحة', 'Swimming'], ['martial', 'رياضات قتالية', 'Martial arts']]],
        ['auto', 'سيارات ودراجات نارية', 'Auto & moto', 'fa-car', [['car-parts', 'قطع غيار', 'Spare parts'], ['car-acc', 'إكسسوارات سيارات', 'Car accessories'], ['car-care', 'عناية وتنظيف', 'Car care'], ['oils', 'زيوت وسوائل', 'Oils & fluids'], ['tires', 'إطارات وبطاريات', 'Tires & batteries'], ['moto', 'دراجات نارية ومستلزماتها', 'Motorcycles']]],
        ['tools', 'عدد وأدوات وبناء', 'Tools & building', 'fa-screwdriver-wrench', [['hand-tools', 'عدد يدوية', 'Hand tools'], ['power-tools', 'عدد كهربائية', 'Power tools'], ['electrical', 'أدوات كهرباء', 'Electrical'], ['plumbing', 'سباكة', 'Plumbing'], ['paint', 'دهانات', 'Paint'], ['building', 'مواد بناء', 'Building materials'], ['safety', 'أدوات سلامة', 'Safety gear']]],
        ['office', 'مكتبة ومستلزمات مكتبية', 'Office & stationery', 'fa-pen-ruler', [['stationery', 'أدوات مكتبية', 'Stationery'], ['school', 'مستلزمات مدرسية', 'School supplies'], ['books', 'كتب', 'Books'], ['art-supplies', 'أدوات فنية ورسم', 'Art supplies'], ['printing', 'طباعة وأحبار', 'Printing & ink'], ['office-furn', 'أثاث مكتبي', 'Office furniture']]],
        ['pets', 'حيوانات أليفة', 'Pets', 'fa-paw', [['pet-food', 'أكل حيوانات', 'Pet food'], ['pet-acc', 'مستلزمات وإكسسوارات', 'Pet supplies'], ['aquarium', 'أحواض وأسماك زينة', 'Aquariums'], ['birds', 'طيور ومستلزماتها', 'Birds'], ['pet-care', 'عناية وصحة', 'Pet care']]],
        ['garden', 'حدائق وزراعة', 'Garden & farming', 'fa-seedling', [['plants', 'نباتات وزهور', 'Plants & flowers'], ['seeds', 'بذور وأسمدة', 'Seeds & fertilizers'], ['garden-tools', 'أدوات حدائق', 'Garden tools'], ['irrigation', 'ري', 'Irrigation'], ['farm-eq', 'معدات زراعية', 'Farm equipment']]],
        ['accessories', 'إكسسوارات ومجوهرات', 'Accessories & jewelry', 'fa-gem', [['jewelry', 'مجوهرات وحلي', 'Jewelry'], ['watches', 'ساعات', 'Watches'], ['sunglasses', 'نظارات شمس', 'Sunglasses'], ['wallets', 'محافظ وأحزمة', 'Wallets & belts'], ['hair-acc', 'إكسسوارات شعر', 'Hair accessories'], ['silver', 'فضة وأكسسوار يدوي', 'Silver & handmade']]],
        ['handmade', 'منتجات يدوية وحرف', 'Handmade & crafts', 'fa-hands', [['crochet', 'كروشيه وتريكو', 'Crochet & knitting'], ['wood', 'خشب وأركت', 'Woodwork'], ['pottery', 'فخار وخزف', 'Pottery'], ['resin', 'ريزن وشموع', 'Resin & candles'], ['leather', 'جلود يدوي', 'Leather'], ['custom', 'مصنوعات حسب الطلب', 'Made to order']]],
        ['industrial', 'جملة ومستلزمات تجارية', 'Wholesale & industrial', 'fa-industry', [['wholesale', 'بيع جملة', 'Wholesale'], ['packaging', 'تعبئة وتغليف', 'Packaging'], ['raw', 'خامات', 'Raw materials'], ['machines', 'ماكينات ومعدات', 'Machines'], ['restaurant-eq', 'معدات مطاعم وكافيهات', 'Restaurant equipment']]],
        ['digital', 'منتجات رقمية', 'Digital products', 'fa-download', [['templates', 'قوالب وتصميمات جاهزة', 'Templates'], ['ebooks', 'كتب ودورات إلكترونية', 'E-books & courses'], ['software', 'برامج وتطبيقات', 'Software & apps'], ['scripts', 'سكريبتات وإضافات', 'Scripts & plugins'], ['graphics', 'جرافيك: لوجوهات وخطوط', 'Graphics & fonts'], ['audio-assets', 'صوتيات وموسيقى', 'Audio assets'], ['video-assets', 'فيديو وموشن جاهز', 'Video assets'], ['accounts-keys', 'اشتراكات وبطاقات رقمية', 'Subscriptions & gift cards']]],
        ['other', 'أخرى', 'Other', 'fa-ellipsis', []],
    ];
    var SERVICE = [
        ['design', 'تصميم وجرافيك', 'Design & graphics', 'fa-palette', [['logo', 'لوجو وهوية بصرية', 'Logo & branding'], ['social-design', 'تصميم سوشيال ميديا', 'Social media design'], ['ui-ux', 'تصميم واجهات UI/UX', 'UI/UX design'], ['print-design', 'مطبوعات وبروشورات', 'Print design'], ['packaging-design', 'تصميم عبوات', 'Packaging design'], ['illustration', 'رسم ورسوم توضيحية', 'Illustration'], ['3d-design', 'تصميم ثلاثي الأبعاد', '3D design'], ['presentation', 'عروض تقديمية', 'Presentations'], ['cv-design', 'سير ذاتية', 'CV design'], ['interior', 'تصميم داخلي ومعماري', 'Interior & architecture']]],
        ['programming', 'برمجة وتطوير', 'Programming & dev', 'fa-laptop-code', [['websites', 'مواقع ويب', 'Websites'], ['ecommerce-dev', 'متاجر إلكترونية', 'E-commerce'], ['mobile-apps', 'تطبيقات موبايل', 'Mobile apps'], ['wordpress', 'ووردبريس وقوالب', 'WordPress'], ['backend', 'باك إند وAPIs', 'Backend & APIs'], ['bots', 'بوتات وأتمتة', 'Bots & automation'], ['games-dev', 'تطوير ألعاب', 'Game dev'], ['bug-fix', 'إصلاح أخطاء وصيانة', 'Bug fixing'], ['devops', 'استضافة وDevOps وأمن', 'Hosting & DevOps'], ['desktop', 'برامج سطح المكتب', 'Desktop apps']]],
        ['ai', 'ذكاء اصطناعي', 'AI services', 'fa-robot', [['ai-chatbots', 'شات بوت مخصص', 'Custom chatbots'], ['ai-content', 'محتوى بالذكاء الاصطناعي', 'AI content'], ['ai-images', 'صور وفيديو بالذكاء الاصطناعي', 'AI images & video'], ['prompt-eng', 'هندسة برومبتات', 'Prompt engineering'], ['ai-automation', 'أتمتة أعمال بالـAI', 'AI automation'], ['ai-training', 'تدريب وورش ذكاء اصطناعي', 'AI training']]],
        ['marketing', 'تسويق رقمي', 'Digital marketing', 'fa-chart-line', [['social-mgmt', 'إدارة سوشيال ميديا', 'Social media management'], ['ads', 'إعلانات ممولة', 'Paid ads'], ['email-mkt', 'تسويق بالبريد', 'Email marketing'], ['influencer', 'تسويق بالمؤثرين', 'Influencer marketing'], ['content-strategy', 'خطط وإستراتيجيات', 'Strategy'], ['affiliate-mkt', 'تسويق بالعمولة', 'Affiliate marketing'], ['brand-consult', 'استشارات علامات', 'Brand consulting'], ['marketplaces', 'إدارة متاجر ومنصات', 'Marketplace management']]],
        ['writing', 'كتابة محتوى', 'Content writing', 'fa-pen-nib', [['articles', 'مقالات ومدونات', 'Articles'], ['copywriting', 'كتابة إعلانية', 'Copywriting'], ['proofreading', 'تدقيق لغوي', 'Proofreading'], ['scripts-w', 'سيناريوهات', 'Scripts'], ['ebook-writing', 'كتب وتأليف', 'Ebooks'], ['product-desc', 'أوصاف منتجات', 'Product descriptions'], ['academic', 'أبحاث وتقارير', 'Research & reports']]],
        ['audio', 'صوتيات', 'Audio', 'fa-headphones', [['voiceover', 'تعليق صوتي', 'Voice-over'], ['music', 'تأليف وإنتاج موسيقى', 'Music production'], ['mixing', 'ميكساج وماسترينج', 'Mixing & mastering'], ['podcast', 'بودكاست', 'Podcast'], ['transcription', 'تفريغ صوتي', 'Transcription']]],
        ['data', 'بيانات وأعمال', 'Data & business', 'fa-chart-simple', [['excel', 'إكسل وجداول', 'Excel & sheets'], ['dashboards', 'لوحات بيانات', 'Dashboards'], ['data-entry', 'إدخال بيانات', 'Data entry'], ['scraping', 'جمع بيانات', 'Data collection'], ['accounting', 'محاسبة وماليات', 'Accounting'], ['business-plan', 'دراسات جدوى وخطط عمل', 'Business plans'], ['virtual-assistant', 'مساعد افتراضي', 'Virtual assistant'], ['hr', 'موارد بشرية وتوظيف', 'HR & recruiting']]],
        ['education', 'تعليم ودروس أونلاين', 'Education & tutoring', 'fa-graduation-cap', [['tutoring', 'دروس خصوصية', 'Tutoring'], ['languages', 'تعليم لغات', 'Languages'], ['courses', 'دورات مهنية', 'Professional courses'], ['coaching', 'كوتشنج وتطوير ذات', 'Coaching'], ['kids-edu', 'تعليم أطفال', 'Kids education'], ['exam-prep', 'تحضير اختبارات', 'Exam prep']]],
        ['support', 'دعم فني وصيانة رقمية', 'Tech support', 'fa-headset', [['remote-support', 'دعم فني عن بعد', 'Remote support'], ['pc-setup', 'تجهيز وصيانة كمبيوتر', 'PC setup'], ['accounts-setup', 'إعداد حسابات ومتاجر', 'Accounts setup'], ['recovery', 'استرجاع بيانات وحسابات', 'Recovery'], ['cybersecurity', 'أمن معلومات', 'Cybersecurity']]],
        ['consulting', 'استشارات', 'Consulting', 'fa-comments', [['legal', 'استشارات قانونية', 'Legal'], ['finance-consult', 'استشارات مالية وضريبية', 'Finance & tax'], ['startup', 'استشارات مشاريع', 'Startups'], ['career', 'استشارات مهنية وسيرة', 'Career'], ['tech-consult', 'استشارات تقنية', 'Tech consulting']]],
        ['local', 'خدمات منزلية وميدانية', 'Local & on-site', 'fa-toolbox', [['home-repair', 'صيانة منزلية', 'Home repair'], ['cleaning-svc', 'تنظيف', 'Cleaning'], ['moving', 'نقل وشحن', 'Moving & delivery'], ['events', 'تنظيم مناسبات', 'Events'], ['photography', 'تصوير فوتوغرافي', 'Photography'], ['beauty-svc', 'تجميل وعناية', 'Beauty services'], ['car-svc', 'خدمات سيارات', 'Car services']]],
        ['other', 'أخرى', 'Other', 'fa-ellipsis', []],
    ];
    // Categories whose services are DELIVERED ONLINE (a "digital service"): used to show the digital-provider fields.
    var DIGITAL_SERVICE_MAINS = ['design', 'programming', 'ai', 'marketing', 'writing', 'audio', 'data', 'education', 'support', 'consulting'];

    function isAr() { return (window.AppState && window.AppState.language) !== 'en'; }
    function shape(list) {
        var ar = isAr();
        return list.map(function (c) {
            return { value: c[0], label: ar ? c[1] : c[2], icon: c[3], subs: c[4].map(function (s) { return { value: s[0], label: ar ? s[1] : s[2] }; }) };
        });
    }
    function list(kind) { return shape(kind === 'product' || kind === 'products' ? PRODUCT : SERVICE); }
    function subsOf(kind, main) { var m = list(kind).find(function (c) { return c.value === main; }); return m ? m.subs : []; }
    function labelOf(kind, main, sub) {
        var m = list(kind).find(function (c) { return c.value === main; }); if (!m) return '';
        var s = sub && m.subs.find(function (x) { return x.value === sub; });
        return s ? m.label + ' › ' + s.label : m.label;
    }
    window.Taxonomy = { products: function () { return list('product'); }, services: function () { return list('service'); }, subsOf: subsOf, labelOf: labelOf, isHiddenListing: isHiddenListing,
        isDigitalService: function (main) { return DIGITAL_SERVICE_MAINS.indexOf(main) !== -1; }, DIGITAL_SERVICE_MAINS: DIGITAL_SERVICE_MAINS };
})();
