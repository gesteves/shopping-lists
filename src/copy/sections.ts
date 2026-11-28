// The store sections. Change them here: no other file and no migration.
//
//   - The order in this file does not matter: the app sorts the sections by
//     label (SORTED_SECTIONS), in the dropdown and in the list view, with
//     "Other" last.
//   - `key` goes in the database. Do not change the key of a section, and
//     do not use a removed key again for a different section. An item with
//     a key that is not here goes back to "not sorted": the classifier
//     sorts it again.
//   - `label` is the text that the app shows. Change it freely.
//   - `hints` go only to the classifier (Claude), to help it select the
//     section. A change of the keys or the hints sorts the items again,
//     except the items where a person selected the section. A change of
//     the classifier prompt (src/prompts/index.ts) does too. A change of a
//     label does not.
//
// Keep this file free of imports: the server, the client, and the scripts
// import it.

export interface Section {
  key: string;
  label: string;
  hints?: readonly string[];
}

export const SECTIONS: readonly Section[] = [
  {
    key: "produce",
    label: "Produce",
    hints: [
      "Fresh Fruit",
      "Fresh Vegetables",
      "Packaged Produce",
      "Fresh Herbs",
      "Bulk Nuts & Seeds",
      "Tofu & Plant-Based Proteins",
      "Dried Fruits & Vegetables",
    ],
  },
  {
    key: "meat-seafood",
    label: "Meat & Seafood",
    hints: [
      "Beef",
      "Chicken",
      "Seafood",
      "Pork",
      "Lamb",
      "Turkey",
      "Sausage",
      "Hot Dogs & Franks",
      "Bacon",
      "Packaged Deli Meats",
      "Sliced Deli Meats",
      "Wild Game",
    ],
  },
  {
    key: "bakery",
    label: "Breads & Bakery",
    hints: ["Breads", "Pastries & Breakfast", "Cakes", "Desserts", "Cookies"],
  },
  {
    key: "deli",
    label: "Deli & Prepared Foods",
    hints: [
      "Entrees",
      "Sides",
      "Deli Salads",
      "Deli Meat & Cheese",
      "Soups, Stews & Chili",
      "Sushi",
      "Appetizers",
      "Sandwich & Wraps",
      "Fresh Dips, Salsa & Spreads",
      "Fresh Pasta & Sauces",
      "Casseroles, Potpies & Quiches",
      "Premade meals",
    ],
  },
  {
    key: "dairy-eggs",
    label: "Dairy, Cheese & Eggs",
    hints: [
      "Milk & Cream",
      "Eggs & Egg Substitutes",
      "Yogurt",
      "Cheese",
      "Milk Alternatives",
      "Butter & Margarine",
      "Cream Cheese",
      "Cottage Cheese",
      "Sour Creams",
      "Specialty Cheese",
    ],
  },
  {
    key: "frozen",
    label: "Frozen Foods",
    hints: [
      "Meals & Entrees",
      "Ice Cream & Novelties",
      "Pizza",
      "Bread & Dough",
      "Fruit",
      "Vegetables",
      "Breakfast Foods",
      "Frozen Meats",
      "Frozen Seafood",
      "Meat Substitutes (Beyond Meat, Impossible)",
      "Dessert & Toppings",
    ],
  },
  {
    key: "snacks",
    label: "Snack Foods",
    hints: [
      "Packaged Nuts & Seeds",
      "Chips & Crisps",
      "Crackers",
      "Candy & Chocolate",
      "Bars",
      "Dried Fruits & Raisins",
      "Popcorn",
      "Pretzels",
      "Packaged Cookies",
      "Snacks & Trail Mixes",
      "Puffed Snacks",
      "Meat Snacks",
      "Fruit Snacks",
      "Applesauce & Fruit Cups",
      "Jarred Salsas, Dips & Spreads",
    ],
  },
  {
    key: "canned-packaged",
    label: "Canned, Jarred & Packaged",
    hints: ["Canned vegetables", "Canned fish", "Canned fruit", "Coconut milk"],
  },
  {
    key: "baking",
    label: "Cooking & Baking",
    hints: ["Flour", "Sugar", "Oils & vinegars", "Baking mixes", "Yeast"],
  },
  {
    key: "cereal",
    label: "Cereal & Granola",
    hints: ["Cereal", "Granola", "Oatmeal", "Pancake mix"],
  },
  {
    key: "soups-broths",
    label: "Soups, Stocks & Broths",
    hints: ["Canned soup", "Stock", "Broth", "Bouillon"],
  },
  { key: "grains-rice", label: "Grains & Rice" },
  { key: "pasta", label: "Pasta & Noodles" },
  {
    key: "sauces",
    label: "Sauces, Gravies & Marinades",
    hints: ["Pasta sauce", "Gravy", "Marinades", "Hot sauce", "Soy sauce"],
  },
  { key: "spices", label: "Spices & Seasoning" },
  { key: "nut-butters", label: "Nut & Seed Butters" },
  {
    key: "jams-spreads",
    label: "Jams, Jellies & Sweet Spreads",
    hints: ["Jam", "Jelly", "Honey", "Syrup"],
  },
  {
    key: "condiments",
    label: "Condiments & Salad Dressings",
    hints: ["Ketchup", "Mustard", "Mayonnaise", "Salad dressing"],
  },
  { key: "pickles", label: "Olives, Pickles & Relishes" },
  { key: "beans", label: "Beans, Lentils & Peas" },
  {
    key: "beverages",
    label: "Beverages",
    hints: [
      "Water",
      "Juices",
      "Sparkling Water",
      "Soft Drinks",
      "Bottled Iced Tea",
      "Sports Drinks",
      "Cocktail Mixers",
    ],
  },
  {
    key: "coffee-tea",
    label: "Coffee & Tea",
    hints: [
      "Coffee beans",
      "Ground coffee",
      "Coffee pods",
      "Instant coffee",
      "Tea bags",
      "Loose-leaf tea",
      "Herbal tea",
    ],
  },
  {
    key: "alcohol",
    label: "Beer, Wine & Spirits",
    hints: ["Beer", "Wine", "Spirits", "Hard cider", "Hard seltzer"],
  },
  {
    key: "household",
    label: "Household",
    hints: [
      "Kids & Baby Essentials",
      "Pet Supplies",
      "Paper & Plastic",
      "Laundry",
      "Dishwashing",
      "Cleaning Supplies",
      "Home Décor",
    ],
  },
  {
    key: "vitamins",
    label: "Vitamins & Supplements",
    hints: [
      "Vitamins & Supplements",
      "Multivitamins",
      "Probiotics & Gut",
      "Immunity",
      "Energy & Mood",
      "Heart",
      "Brain & Memory",
      "Women's Supplements",
      "Children's Vitamins & Supplements",
      "Protein & Sports Nutrition",
      "Beauty & Collagen",
      "Superfoods, Greens & Seeds",
      "Herbs & Homeopathy",
    ],
  },
  {
    key: "pharmacy",
    label: "Pharmacy",
    hints: [
      "Medications",
      "Prescriptions",
      "Pain Relief",
      "Cold, Flu & Cough",
      "Allergy & Sinus",
      "Digestive Health",
      "Sleep Aids",
      "First Aid",
      "Eye & Ear Care",
    ],
  },
  {
    key: "personal-care",
    label: "Personal Care & Beauty",
    hints: [
      "Bath & Body",
      "Skin Care",
      "Oral Care",
      "Hair Care",
      "Deodorants & Shave",
      "Hand Soap & Sanitizers",
      "Women's Care",
      "Baby & Child Care",
      "Aromatherapy",
      "Makeup & Fragrance",
    ],
  },
];

/** The sections in the order that the app shows them: by label. */
export const SORTED_SECTIONS: readonly Section[] = [...SECTIONS].sort((a, b) =>
  a.label.localeCompare(b.label, "en"),
);
