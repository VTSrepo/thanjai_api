// Starting data for the Holiday Packages page (/holiday), taken from "REVISED CATERING" (Dec 23), with Thanjai's later changes.
// Used once per organisation by migrations/018_holiday.js; everything is editable afterwards in /holiday/admin.
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const L = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

const V_APP = L('Vegetable Samosa, Onion Samosa, Potato Bonda, Veg Spring Roll, Medhu Vada, Onion Bhajji, Vegetable Rolls');
const N_APP = L('Chicken Pakora, Chicken Samosa, Fish Pakora, Chicken Roll, Lamb Roll');
const V_CURRY = L('Paneer Butter Masala, Paneer Tikka Masala, Paneer Chettinadu, Palak Paneer, Channa Masala, Vegetable Kurma, Kadai Vegetable, South Indian Dal, Dal Palak, Eggplant Curry, Sambar, Soya Tikka Masala');
const N_CURRY = L('Butter Chicken, Chicken Curry, Chicken Chettinad, Chicken Tikka Masala, Pepper Chicken Masala, Lamb Vindaloo, Kadai Shrimp, Kadai Chicken, Aloo Chicken Curry, Lamb Curry, Shrimp Pepper, Shrimp Curry');
const V_MAIN = L('Vegetable Biryani, Vegetable Fried Rice, Ghee Rice, Vegetable Kothu, Vegetable Noodles');
const N_MAIN = L('Chicken Biryani, Chicken Fried Rice, Lamb Biryani, Shrimp Biryani, Chicken Noodles, Egg Kothu, Lamb Kothu, Chicken Kothu');
const BREAD = L('Plain Naan, Garlic Naan, Chapathi, Butter Naan, Parotta');
const DESSERT = L('Gulab Jamun, Rasmalai, Carrot Halwa, Moong Dal Halwa, Rava Kesari, Bread Halwa');

const LABEL_FR = { 'Main Course': 'Plat principal', Soup: 'Soupe', Appetizer: 'Entrée', Appetizers: 'Entrées', Curries: 'Caris', Rice: 'Riz', 'Biryani or rice': 'Biryani ou riz', Biryani: 'Biryani', 'Rice dishes': 'Plats de riz', Bread: 'Pain', Dessert: 'Dessert', Desserts: 'Desserts' };
const G = (key, label, choose, names) => ({ key, label, label_fr: LABEL_FR[label], choose, dishes: names.map(slug) });
// qty = pieces, mixed freely up to the number included. box = containers: all must be chosen, the same dish may be taken more than once.
const M = (mode, ...a) => ({ ...G(...a), mode });
const menu = ({ pieces, curries, mains }) => {
  const side = (app, curry, main) => [
    M('qty', 'appetizer', 'Appetizers', pieces, app), M('box', 'curry', 'Curries', curries, curry), M('box', 'rice', 'Main Course', mains, main),
    M('qty', 'bread', 'Bread', pieces, BREAD), M('qty', 'dessert', 'Dessert', pieces, DESSERT),
  ];
  return { V: side(V_APP, V_CURRY, V_MAIN), N: side(N_APP, N_CURRY, N_MAIN) };
};

// [id, name, French name, tagline, serves, pieces, curries, mains, Veg regular and holiday price, Non-Veg regular and holiday price, costly dishes allowed]
const PACKAGES = [
  ['MINI', 'Holiday Mini Feast', 'Mini-festin des Fêtes', 'Small family celebration', '5–6', 6, 2, 2, 76, 70, 93, 85, 1],
  ['FAMILY', 'Festive Family Feast', 'Festin familial des Fêtes', 'Perfect for family dinners', '8–10', 10, 3, 2, 110, 100, 132, 120, 1],
  ['GRAND', 'Grand Holiday Feast', 'Grand festin des Fêtes', 'For larger families and private parties', '12–15', 15, 3, 4, 160, 145, 193, 175, 2],
  ['ROYAL', 'Royal Festive Banquet', 'Banquet royal des Fêtes', 'For large gatherings and special events', '15–20', 20, 5, 4, 210, 190, 255, 230, 2],
  ['ULTIMATE', 'Ultimate Holiday Celebration', 'Célébration ultime des Fêtes', 'For corporate events and grand celebrations', '20–25', 25, 8, 5, 260, 235, 322, 290, 2],
].map(([package_id, name, name_fr, tagline, serves, pieces, curries, mains, price_veg, offer_veg, price_nonveg, offer_nonveg, cap], i) => ({
  package_id, name, name_fr, tagline, serves, price_veg, offer_veg, price_nonveg, offer_nonveg, max_costly_veg: cap, max_costly_nonveg: cap, sort_order: i + 1,
  quantities: `${pieces} appetizer picks, ${curries} curries (500 g each), ${mains} main courses (900 g each), ${pieces} breads and ${pieces} desserts`,
  quantities_fr: `${pieces} choix d’entrées, ${curries} caris (500 g chacun), ${mains} plats principaux (900 g chacun), ${pieces} pains et ${pieces} desserts`,
  included: null, included_fr: null, menu: menu({ pieces, curries, mains }),
}));

const NONVEG = new Set([...N_APP, ...N_CURRY, ...N_MAIN]);
const kinds = [['appetizer', [...V_APP, ...N_APP]], ['curry', [...V_CURRY, ...N_CURRY]], ['rice', [...V_MAIN, ...N_MAIN]], ['bread', BREAD], ['dessert', DESSERT]];
const DISHES = [];
kinds.forEach(([category, names]) => names.forEach((dish_name) => DISHES.push({ dish_id: slug(dish_name), dish_name, category, diet: NONVEG.has(dish_name) ? 'N' : 'V', sort_order: DISHES.length + 1 })));

const DISH_FR = {
  'Vegetable Samosa': 'Samosa aux légumes', 'Onion Samosa': 'Samosa à l’oignon', 'Potato Bonda': 'Bonda aux pommes de terre', 'Veg Spring Roll': 'Rouleau de printemps aux légumes', 'Onion Bhajji': 'Bhajji à l’oignon',
  'Vegetable Rolls': 'Roulés aux légumes', 'Chicken Pakora': 'Pakora au poulet', 'Chicken Samosa': 'Samosa au poulet', 'Fish Pakora': 'Pakora au poisson', 'Chicken Roll': 'Roulé au poulet',
  'Lamb Roll': 'Roulé à l’agneau', 'Vegetable Kurma': 'Kurma de légumes', 'Kadai Vegetable': 'Légumes Kadai', 'South Indian Dal': 'Dal du sud de l’Inde', 'Eggplant Curry': 'Cari d’aubergines',
  'Butter Chicken': 'Poulet au beurre', 'Chicken Curry': 'Cari de poulet', 'Chicken Chettinad': 'Poulet Chettinad', 'Chicken Tikka Masala': 'Poulet Tikka Masala', 'Pepper Chicken Masala': 'Masala de poulet au poivre',
  'Lamb Vindaloo': 'Vindaloo d’agneau', 'Kadai Shrimp': 'Crevettes Kadai', 'Kadai Chicken': 'Poulet Kadai', 'Aloo Chicken Curry': 'Cari de poulet et pommes de terre', 'Lamb Curry': 'Cari d’agneau',
  'Shrimp Pepper': 'Crevettes au poivre', 'Shrimp Curry': 'Cari de crevettes', 'Vegetable Biryani': 'Biryani aux légumes', 'Vegetable Fried Rice': 'Riz frit aux légumes', 'Ghee Rice': 'Riz au ghee',
  'Vegetable Kothu': 'Kothu aux légumes', 'Vegetable Noodles': 'Nouilles aux légumes', 'Chicken Biryani': 'Biryani au poulet', 'Chicken Fried Rice': 'Riz frit au poulet', 'Lamb Biryani': 'Biryani à l’agneau',
  'Shrimp Biryani': 'Biryani aux crevettes', 'Chicken Noodles': 'Nouilles au poulet', 'Egg Kothu': 'Kothu aux œufs', 'Lamb Kothu': 'Kothu à l’agneau', 'Chicken Kothu': 'Kothu au poulet',
  'Plain Naan': 'Naan nature', 'Garlic Naan': 'Naan à l’ail', 'Chapathi': 'Chapati', 'Butter Naan': 'Naan au beurre', 'Carrot Halwa': 'Halwa aux carottes', 'Moong Dal Halwa': 'Halwa au moong dal',
  'Bread Halwa': 'Halwa au pain',
};
// dishes with no entry (Paneer 65, Rasmalai, Sambar...) keep the same name in French
DISHES.forEach((d) => { d.dish_name_fr = DISH_FR[d.dish_name] || d.dish_name; });

const SETTINGS = {
  menu_version: 5, // see migrations/018_holiday.js
  ordering_open: 'Y', offer_name: 'Special Holiday Offer', offer_name_fr: 'Offre spéciale des Fêtes', discount_pct: 0, // packages have their own holiday price
  first_pickup: '2026-12-23', last_pickup: '2027-01-03', closed_dates: '2026-12-29', // Tuesday: closed
  day_start: '11:30', day_end: '21:30', slot_minutes: 30, notice_hours: 24, max_orders_per_day: 0,
  taxable: 'Y', gst_rate: 5, qst_rate: 9.975,
  pickup_address: '8453 Chemin Dalton, Mont-Royal, QC H4T 1V5',
  phone: '+1 263-993-9656', whatsapp_number: '', contact_email: 'info@thanjaigroup.com', notify_email: 'thanjairestaurant@gmail.com',
};
// Top-up options, for any package: { course: [name, French name, size, price, V or N] }
const ADDONS = Object.entries({
  appetizer: [
    ['Vegetable Samosa', 'Samosa aux légumes', '1 piece', 1.5, 'V'],
    ['Veg Pakora', 'Pakora aux légumes', '500 g', 12, 'V'],
    ['Vegetable Manchurian', 'Légumes Manchurian', '500 g', 12, 'V'],
    ['Gobi 65', 'Gobi 65 (chou-fleur)', '500 g', 12, 'V'],
    ['Paneer 65', 'Paneer 65', '500 g', 15, 'V'],
    ['Chilli Paneer', 'Paneer au piment', '500 g', 15, 'V'],
    ['Paneer Tikka', 'Paneer Tikka', '500 g', 15, 'V'],
    ['Chicken Samosa', 'Samosa au poulet', '1 piece', 2, 'N'],
    ['Chicken Manchurian', 'Poulet Manchurian', '500 g', 15, 'N'],
    ['Chicken 777', 'Poulet 777', '500 g', 15, 'N'],
    ['Chicken 65', 'Poulet 65', '500 g', 15, 'N'],
    ['Chilli Chicken', 'Poulet au piment', '500 g', 15, 'N'],
    ['Chicken Sukka', 'Sukka de poulet', '500 g', 15, 'N'],
    ['Tandoori Chicken Tikka', 'Poulet Tikka Tandoori', '500 g', 15, 'N'],
    ['Fish Pakora', 'Pakora au poisson', '500 g', 14, 'N'],
  ],
  curry: [
    ['Paneer Butter Masala', 'Paneer Butter Masala', '500 g', 15, 'V'],
    ['Butter Chicken', 'Poulet au beurre', '500 g', 15, 'N'],
    ['Chettinad Curry', 'Cari Chettinad', '500 g', 16, 'N'],
    ['Boneless Chicken Curry', 'Cari de poulet désossé', '500 g', 17, 'N'],
    ['Lamb Curry', 'Cari d’agneau', '500 g', 18, 'N'],
  ],
  rice: [
    ['Vegetable Biryani', 'Biryani aux légumes', '900 g', 12, 'V'],
    ['Chicken Biryani', 'Biryani au poulet', '900 g', 16, 'N'],
  ],
  bread: [
    ['Plain Naan', 'Naan nature', '1 piece', 2, 'V'],
    ['Butter Naan', 'Naan au beurre', '1 piece', 2.5, 'V'],
    ['Garlic Naan', 'Naan à l’ail', '1 piece', 3, 'V'],
    ['Chapathi', 'Chapati', '1 piece', 1.5, 'V'],
    ['Parotta', 'Parotta', '1 piece', 2.5, 'V'],
  ],
  dessert: [
    ['Gulab Jamun', 'Gulab Jamun', '1 piece', 1.5, 'V'],
    ['Rasmalai', 'Rasmalai', '1 piece', 1.5, 'V'],
    ['Carrot Halwa', 'Halwa aux carottes', '1 piece', 3, 'V'],
    ['Moong Dal Halwa', 'Halwa au moong dal', '1 piece', 4, 'V'],
    ['Kesari', 'Kesari', '1 piece', 3, 'V'],
  ],
}).flatMap(([category, list]) => list.map(([addon_name, addon_name_fr, size, price, diet]) => ({ addon_name, addon_name_fr, category, size, price, diet })));
// The other package dishes, with no price yet (0): only the admin shows them until a price is entered
const topupSize = (d) => ({ curry: '500 g', rice: '900 g' }[d.category] || (d.dish_name === 'Chicken Pakora' ? '500 g' : '1 piece'));
DISHES.filter((d) => !ADDONS.some((a) => a.addon_name === d.dish_name)).forEach((d) => ADDONS.push({ addon_name: d.dish_name, addon_name_fr: d.dish_name_fr, category: d.category, size: topupSize(d), price: 0, diet: d.diet }));
// page order: by course, vegetarian first
const courseNo = (a) => ['appetizer', 'curry', 'rice', 'bread', 'dessert'].indexOf(a.category) * 2 + (a.diet === 'V' ? 0 : 1);
ADDONS.sort((a, b) => courseNo(a) - courseNo(b)).forEach((a, i) => { a.size_fr = a.size.replace('pcs', 'morceaux').replace('1 piece', '1 morceau'); a.sort_order = i + 1; });
module.exports = { PACKAGES, DISHES, ADDONS, SETTINGS, LABEL_FR, slug };
