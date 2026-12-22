// Starting data for the Holiday Packages page (/holiday), taken from "THANJAI CATERERS - HOLIDAY PARTY PACKAGES".
// Used once per organisation by migrations/018_holiday.js; everything is editable afterwards in /holiday/admin.
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const L = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

const V_APP = L('Vegetable Samosa, Onion Samosa, Gobi 65, Gobi Manchurian, Paneer 65, Veg Pakora, Veg Spring Roll, Medhu Vada, Onion Bhajji, Vegetable Rolls');
const V_APP_PLUS = [...V_APP, 'Sambar Vada', 'Veg Cutlet'];
const N_APP = L('Chicken 65, Chicken 777, Chicken Pakora, Chicken Lollipop, Chicken Manchurian, Chilli Chicken, Chicken Samosa, Fish Pakora, Shrimp Fry, Chilli Shrimp, Chicken Roll, Lamb Roll, Chicken Sukka, Lamb Sukka');
const V_CURRY = L('Paneer Butter Masala, Paneer Tikka Masala, Paneer Chettinadu, Palak Paneer, Channa Masala, Vegetable Kurma, Kadai Vegetable, South Indian Dal, Dal Palak, Eggplant Curry, Sambar, Soya Tikka Masala');
const N_CURRY = L('Butter Chicken, Chicken Curry, Chicken Chettinad, Chicken Tikka Masala, Pepper Chicken Masala, Kadai Chicken, Aloo Chicken Curry, Lamb Curry, Lamb Vindaloo, Shrimp Curry, Shrimp Pepper Masala, Butter Shrimp, Kadai Shrimp');
const PLAIN = L('Ghee Rice, Jeera Rice, Plain Rice');
const N_BIRYANI = L('Chicken Biryani, Chicken 65 Biryani, Chicken Tikka Biryani, Lamb Biryani, Shrimp Biryani, Egg Biryani');
const N_FRIED = L('Chicken Fried Rice, Lamb Fried Rice, Shrimp Fried Rice');
const N_NOODLES = L('Egg Fried Rice, Chicken Noodles, Lamb Noodles, Shrimp Noodles, Egg Noodles');
const V_RICE_BIG = ['Vegetable Biryani', ...PLAIN, 'Vegetable Fried Rice', 'Vegetable Noodles'];
const N_RICE_BIG = [...N_BIRYANI, ...PLAIN, ...N_FRIED, ...N_NOODLES];
const BREAD = L('Plain Naan, Butter Naan, Garlic Naan, Parotta, Chapathi');
const DESSERT = L('Gulab Jamun, Rasmalai, Carrot Halwa, Ashoka, Rava Kesari, Bread Halwa');
const V_SOUP = L('Rasam, Dal Soup, Hot & Sour Veg Soup');
const N_SOUP = L('Rasam, Chicken Rasam Soup, Hot & Sour Chicken Soup');

const LABEL_FR = { 'Main Course': 'Plat principal', Soup: 'Soupe', Appetizer: 'Entrée', Appetizers: 'Entrées', Curries: 'Caris', Rice: 'Riz', 'Biryani or rice': 'Biryani ou riz', Biryani: 'Biryani', 'Rice dishes': 'Plats de riz', Bread: 'Pain', Dessert: 'Dessert', Desserts: 'Desserts' };
const G = (key, label, choose, names) => ({ key, label, label_fr: LABEL_FR[label], choose, dishes: names.map(slug) });
// by quantity: customers mix the dishes freely, choose = how many pieces are included
const Q = (...a) => ({ ...G(...a), mode: 'qty' });
const menu = ({ soup, app, curry, rice, breads, desserts, vApp, vRice, nRice }) => {
  const side = (s, a, c, r) => [
    ...(soup ? [G('soup', 'Soup', soup, s)] : []),
    G('appetizer', app > 1 ? 'Appetizers' : 'Appetizer', app, a),
    G('curry', 'Curries', curry, c),
    G('rice', 'Main Course', rice, r),
    Q('bread', 'Bread', breads, BREAD),
    Q('dessert', 'Dessert', desserts, DESSERT),
  ];
  return { V: side(V_SOUP, vApp, V_CURRY, vRice), N: side(N_SOUP, N_APP, N_CURRY, nRice) };
};
const ACC = 'Raita, chutney, sambar, pickle and papad (selection decided by Thanjai)';

const PACKAGES = [
  { package_id: 'MINI', name: 'Holiday Mini Feast', tagline: 'Small family celebration', serves: '2–3', price_veg: 50, price_nonveg: 75, max_costly_veg: 1, max_costly_nonveg: 1, sort_order: 1,
    quantities: '4 samosas, 2 × 350 g curries, 500 g cooked rice, 3 breads and 3 dessert portions', included: ACC,
    menu: menu({ app: 1, curry: 2, rice: 1, breads: 3, desserts: 3, vApp: V_APP, vRice: [...PLAIN, 'Vegetable Biryani', 'Vegetable Fried Rice'], nRice: [...PLAIN, ...N_BIRYANI, ...N_FRIED] }) },
  { package_id: 'FAMILY', name: 'Festive Family Feast', tagline: 'Perfect for family dinners', serves: '4–5', price_veg: 100, price_nonveg: 120, max_costly_veg: 1, max_costly_nonveg: 1, sort_order: 2,
    quantities: '12 appetizer pieces, 2 × 650 g curries, 1 kg biryani, 5 breads, 250 g raita and 5 dessert portions', included: ACC,
    menu: menu({ app: 2, curry: 2, rice: 1, breads: 5, desserts: 5, vApp: V_APP_PLUS, vRice: ['Vegetable Biryani', ...PLAIN, 'Vegetable Fried Rice'], nRice: [...N_BIRYANI, ...PLAIN, ...N_FRIED] }) },
  { package_id: 'CELEBRATION', name: 'Holiday Celebration', tagline: 'For friends and family gatherings', serves: '6–8', price_veg: 150, price_nonveg: 170, max_costly_veg: 1, max_costly_nonveg: 1, sort_order: 3,
    quantities: '24 appetizer pieces, 3 × 700 g curries, 1.5 kg biryani, 8 breads, 400 g raita and 8 dessert portions', included: ACC,
    menu: menu({ app: 2, curry: 3, rice: 1, breads: 8, desserts: 8, vApp: V_APP_PLUS, vRice: ['Vegetable Biryani'], nRice: N_BIRYANI }) },
  { package_id: 'GRAND', name: 'Grand Holiday Feast', tagline: 'For larger families and private parties', serves: '10–12', price_veg: 250, price_nonveg: 270, max_costly_veg: 2, max_costly_nonveg: 2, sort_order: 4,
    quantities: '36 appetizer pieces, 3 × 1.2 kg curries, 2 kg biryani, 1 kg ghee rice, 12 breads, 600 g raita and 12 assorted dessert portions', included: ACC,
    menu: menu({ app: 3, curry: 3, rice: 2, breads: 12, desserts: 12, vApp: V_APP_PLUS, vRice: V_RICE_BIG, nRice: N_RICE_BIG }) },
  { package_id: 'ROYAL', name: 'Royal Festive Banquet', tagline: 'For large gatherings and special events', serves: '15–18', price_veg: 350, price_nonveg: 370, max_costly_veg: 2, max_costly_nonveg: 2, sort_order: 5,
    quantities: '2.5 L soup, 54 appetizer pieces, 4 × 1.3 kg curries, 4 kg combined rice dishes, 18 breads, 1 kg raita and 18 assorted dessert portions', included: ACC,
    menu: menu({ soup: 1, app: 3, curry: 4, rice: 2, breads: 18, desserts: 18, vApp: V_APP_PLUS, vRice: V_RICE_BIG, nRice: N_RICE_BIG }) },
  { package_id: 'ULTIMATE', name: 'Ultimate Holiday Celebration', tagline: 'For corporate events and grand celebrations', serves: '20–25', price_veg: 500, price_nonveg: 520, max_costly_veg: 2, max_costly_nonveg: 2, sort_order: 6,
    quantities: '4 L soup, 80 appetizer pieces, 4 × 1.8 kg curries, 5.5 kg combined rice dishes, 25 breads, 1.5 kg raita, 30 assorted dessert portions and 4 L masala tea', included: `${ACC}; masala tea`,
    menu: menu({ soup: 1, app: 4, curry: 4, rice: 2, breads: 25, desserts: 30, vApp: V_APP_PLUS, vRice: V_RICE_BIG, nRice: N_RICE_BIG }) },
];

const NONVEG = new Set([...N_APP, ...N_CURRY, ...N_BIRYANI, ...N_FRIED, ...N_NOODLES, ...N_SOUP.slice(1)]);
const kinds = [['soup', [...V_SOUP, ...N_SOUP]], ['appetizer', [...V_APP_PLUS, ...N_APP]], ['curry', [...V_CURRY, ...N_CURRY]],
  ['rice', [...V_RICE_BIG, ...N_RICE_BIG]], ['bread', BREAD], ['dessert', DESSERT]];
const DISHES = [];
kinds.forEach(([category, names]) => names.forEach((dish_name) => {
  const dish_id = slug(dish_name);
  if (!DISHES.some((d) => d.dish_id === dish_id)) DISHES.push({ dish_id, dish_name, category, diet: NONVEG.has(dish_name) ? 'N' : 'V', sort_order: DISHES.length + 1 });
}));

const DISH_FR = {
  'Vegetable Samosa': 'Samosa aux légumes', 'Onion Samosa': 'Samosa à l’oignon', 'Gobi 65': 'Gobi 65 (chou-fleur)', 'Gobi Manchurian': 'Gobi Manchurian (chou-fleur)', 'Veg Pakora': 'Pakora aux légumes',
  'Veg Spring Roll': 'Rouleau de printemps aux légumes', 'Onion Bhajji': 'Bhajji à l’oignon', 'Vegetable Rolls': 'Roulés aux légumes', 'Veg Cutlet': 'Galette de légumes',
  'Chicken 65': 'Poulet 65', 'Chicken 777': 'Poulet 777', 'Chicken Pakora': 'Pakora au poulet', 'Chicken Lollipop': 'Lollipop de poulet', 'Chicken Manchurian': 'Poulet Manchurian', 'Chilli Chicken': 'Poulet au piment',
  'Chicken Samosa': 'Samosa au poulet', 'Fish Pakora': 'Pakora au poisson', 'Shrimp Fry': 'Crevettes frites', 'Chilli Shrimp': 'Crevettes au piment', 'Chicken Roll': 'Roulé au poulet', 'Lamb Roll': 'Roulé à l’agneau', 'Chicken Sukka': 'Sukka de poulet', 'Lamb Sukka': 'Sukka d’agneau',
  'Vegetable Kurma': 'Kurma de légumes', 'Kadai Vegetable': 'Légumes Kadai', 'South Indian Dal': 'Dal du sud de l’Inde', 'Eggplant Curry': 'Cari d’aubergines',
  'Butter Chicken': 'Poulet au beurre', 'Chicken Curry': 'Cari de poulet', 'Chicken Chettinad': 'Poulet Chettinad', 'Chicken Tikka Masala': 'Poulet Tikka Masala', 'Pepper Chicken Masala': 'Masala de poulet au poivre', 'Kadai Chicken': 'Poulet Kadai',
  'Aloo Chicken Curry': 'Cari de poulet et pommes de terre', 'Lamb Curry': 'Cari d’agneau', 'Lamb Vindaloo': 'Vindaloo d’agneau', 'Shrimp Curry': 'Cari de crevettes', 'Shrimp Pepper Masala': 'Masala de crevettes au poivre', 'Butter Shrimp': 'Crevettes au beurre', 'Kadai Shrimp': 'Crevettes Kadai',
  'Ghee Rice': 'Riz au ghee', 'Jeera Rice': 'Riz au cumin', 'Plain Rice': 'Riz nature', 'Vegetable Biryani': 'Biryani aux légumes', 'Vegetable Fried Rice': 'Riz frit aux légumes', 'Vegetable Noodles': 'Nouilles aux légumes',
  'Chicken Biryani': 'Biryani au poulet', 'Chicken 65 Biryani': 'Biryani au poulet 65', 'Chicken Tikka Biryani': 'Biryani au poulet tikka', 'Lamb Biryani': 'Biryani à l’agneau', 'Shrimp Biryani': 'Biryani aux crevettes', 'Egg Biryani': 'Biryani aux œufs',
  'Chicken Fried Rice': 'Riz frit au poulet', 'Lamb Fried Rice': 'Riz frit à l’agneau', 'Shrimp Fried Rice': 'Riz frit aux crevettes', 'Egg Fried Rice': 'Riz frit aux œufs',
  'Chicken Noodles': 'Nouilles au poulet', 'Lamb Noodles': 'Nouilles à l’agneau', 'Shrimp Noodles': 'Nouilles aux crevettes', 'Egg Noodles': 'Nouilles aux œufs',
  'Plain Naan': 'Naan nature', 'Butter Naan': 'Naan au beurre', 'Garlic Naan': 'Naan à l’ail', Chapathi: 'Chapati', 'Carrot Halwa': 'Halwa aux carottes', 'Bread Halwa': 'Halwa au pain',
  'Dal Soup': 'Soupe de dal', 'Hot & Sour Veg Soup': 'Soupe aigre-piquante aux légumes', 'Chicken Rasam Soup': 'Soupe rasam au poulet', 'Hot & Sour Chicken Soup': 'Soupe aigre-piquante au poulet',
};
// dishes with no entry (Paneer 65, Rasmalai, Sambar...) keep the same name in French
DISHES.forEach((d) => { d.dish_name_fr = DISH_FR[d.dish_name] || d.dish_name; });

const ACC_FR = 'Raïta, chutney, sambar, marinade et papadum (choix fait par Thanjai)';
const PACKAGE_FR = {
  MINI: ['Mini-festin des Fêtes', '4 samosas, 2 caris de 350 g, 500 g de riz cuit, 3 pains et 3 portions de dessert'],
  FAMILY: ['Festin familial des Fêtes', '12 bouchées en entrée, 2 caris de 650 g, 1 kg de biryani, 5 pains, 250 g de raïta et 5 portions de dessert'],
  CELEBRATION: ['Célébration des Fêtes', '24 bouchées en entrée, 3 caris de 700 g, 1,5 kg de biryani, 8 pains, 400 g de raïta et 8 portions de dessert'],
  GRAND: ['Grand festin des Fêtes', '36 bouchées en entrée, 3 caris de 1,2 kg, 2 kg de biryani, 1 kg de riz au ghee, 12 pains, 600 g de raïta et 12 portions de desserts assortis'],
  ROYAL: ['Banquet royal des Fêtes', '2,5 L de soupe, 54 bouchées en entrée, 4 caris de 1,3 kg, 4 kg de plats de riz, 18 pains, 1 kg de raïta et 18 portions de desserts assortis'],
  ULTIMATE: ['Célébration ultime des Fêtes', '4 L de soupe, 80 bouchées en entrée, 4 caris de 1,8 kg, 5,5 kg de plats de riz, 25 pains, 1,5 kg de raïta, 30 portions de desserts assortis et 4 L de thé masala'],
};
PACKAGES.forEach((p) => { [p.name_fr, p.quantities_fr] = PACKAGE_FR[p.package_id]; p.included_fr = p.package_id === 'ULTIMATE' ? `${ACC_FR}; thé masala` : ACC_FR; });

const SETTINGS = {
  ordering_open: 'Y', offer_name: 'Holiday offer', offer_name_fr: 'Offre des Fêtes', discount_pct: 15,
  first_pickup: '2026-12-23', last_pickup: '2027-01-03', closed_dates: '2026-12-29', // Tuesday: closed
  day_start: '11:30', day_end: '21:30', slot_minutes: 30, notice_hours: 24, max_orders_per_day: 0,
  taxable: 'Y', gst_rate: 5, qst_rate: 9.975,
  pickup_address: '8453 Chemin Dalton, Mont-Royal, QC H4T 1V5',
  phone: '+1 263-993-9656', whatsapp_number: '', contact_email: 'info@thanjaigroup.com', notify_email: 'thanjairestaurant@gmail.com',
};
// Top-up options, for any package ("Additional party options" of the holiday menu PDF, g / kg written as ml / litre)
const ADDONS = [
  ['Vegetable Samosa', 'Samosa aux légumes', '10 pcs', '10 morceaux', 15, 'V'], ['Chicken Samosa', 'Samosa au poulet', '10 pcs', '10 morceaux', 20, 'N'],
  ['Chicken 65', 'Poulet 65', '500 ml', '500 ml', 25, 'N'], ['Fish Pakora', 'Pakora au poisson', '500 ml', '500 ml', 30, 'N'],
  ['Paneer Tikka', 'Paneer Tikka', '500 ml', '500 ml', 30, 'V'], ['Tandoori Chicken Tikka', 'Poulet Tikka Tandoori', '500 ml', '500 ml', 30, 'N'],
  ['Butter Chicken', 'Poulet au beurre', '1 litre', '1 litre', 40, 'N'], ['Paneer Butter Masala', 'Paneer Butter Masala', '1 litre', '1 litre', 35, 'V'],
  ['Lamb Curry', 'Cari d’agneau', '1 litre', '1 litre', 50, 'N'], ['Chicken Biryani', 'Biryani au poulet', '1 litre', '1 litre', 30, 'N'],
  ['Vegetable Biryani', 'Biryani aux légumes', '1 litre', '1 litre', 25, 'V'], ['Garlic Naan', 'Naan à l’ail', '5 pcs', '5 morceaux', 15, 'V'],
  ['Gulab Jamun', 'Gulab Jamun', '10 pcs', '10 morceaux', 15, 'V'], ['Rasmalai', 'Rasmalai', '10 pcs', '10 morceaux', 20, 'V'],
  ['Mango Lassi', 'Lassi à la mangue', '1 litre', '1 litre', 12, 'V'], ['Masala Tea', 'Thé masala', '2 litres', '2 litres', 20, 'V'],
].map(([addon_name, addon_name_fr, size, size_fr, price, diet], i) => ({ addon_name, addon_name_fr, size, size_fr, price, diet, sort_order: i + 1 }));
module.exports = { PACKAGES, DISHES, ADDONS, SETTINGS, LABEL_FR, slug };
