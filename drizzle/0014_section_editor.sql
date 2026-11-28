CREATE TABLE `sections` (
	`key` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`hints` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_by` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_via` text DEFAULT 'app' NOT NULL,
	`deleted_at` integer,
	`clocks` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
-- The first store sections: before the section editor, they were in a code file.
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('produce', 'Produce', '["Fresh Fruit","Fresh Vegetables","Packaged Produce","Fresh Herbs","Bulk Nuts & Seeds","Tofu & Plant-Based Proteins","Dried Fruits & Vegetables"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('meat-seafood', 'Meat & Seafood', '["Beef","Chicken","Seafood","Pork","Lamb","Turkey","Sausage","Hot Dogs & Franks","Bacon","Packaged Deli Meats","Sliced Deli Meats","Wild Game"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('bakery', 'Breads & Bakery', '["Breads","Pastries & Breakfast","Cakes","Desserts","Cookies"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('deli', 'Deli & Prepared Foods', '["Entrees","Sides","Deli Salads","Deli Meat & Cheese","Soups & Stews","Chili","Sushi","Appetizers","Sandwich & Wraps","Fresh Dips & Salsa","Fresh Spreads","Fresh Pasta & Sauces","Casseroles","Potpies & Quiches","Premade meals"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('dairy-eggs', 'Dairy, Cheese & Eggs', '["Milk & Cream","Eggs & Egg Substitutes","Yogurt","Cheese","Milk Alternatives","Butter & Margarine","Cream Cheese","Cottage Cheese","Sour Creams","Specialty Cheese"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('frozen', 'Frozen Foods', '["Meals & Entrees","Ice Cream & Novelties","Pizza","Bread & Dough","Fruit","Vegetables","Breakfast Foods","Frozen Meats","Frozen Seafood","Meat Substitutes (Beyond Meat or Impossible)","Dessert & Toppings"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('snacks', 'Snack Foods', '["Packaged Nuts & Seeds","Chips & Crisps","Crackers","Candy & Chocolate","Bars","Dried Fruits & Raisins","Popcorn","Pretzels","Packaged Cookies","Snacks & Trail Mixes","Puffed Snacks","Meat Snacks","Fruit Snacks","Applesauce & Fruit Cups","Jarred Salsas & Dips","Jarred Spreads"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('canned-packaged', 'Canned, Jarred & Packaged', '["Canned vegetables","Canned fish","Canned fruit","Coconut milk"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('baking', 'Cooking & Baking', '["Flour","Sugar","Oils & vinegars","Baking mixes","Yeast"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('cereal', 'Cereal & Granola', '["Cereal","Granola","Oatmeal","Pancake mix"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('soups-broths', 'Soups, Stocks & Broths', '["Canned soup","Stock","Broth","Bouillon"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('grains-rice', 'Grains & Rice', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('pasta', 'Pasta & Noodles', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('sauces', 'Sauces, Gravies & Marinades', '["Pasta sauce","Gravy","Marinades","Hot sauce","Soy sauce"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('spices', 'Spices & Seasoning', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('nut-butters', 'Nut & Seed Butters', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('jams-spreads', 'Jams, Jellies & Sweet Spreads', '["Jam","Jelly","Honey","Syrup"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('condiments', 'Condiments & Salad Dressings', '["Ketchup","Mustard","Mayonnaise","Salad dressing"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('pickles', 'Olives, Pickles & Relishes', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('beans', 'Beans, Lentils & Peas', '[]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('beverages', 'Beverages', '["Water","Juices","Sparkling Water","Soft Drinks","Bottled Iced Tea","Sports Drinks","Cocktail Mixers"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('coffee-tea', 'Coffee & Tea', '["Coffee beans","Ground coffee","Coffee pods","Instant coffee","Tea bags","Loose-leaf tea","Herbal tea"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('alcohol', 'Beer, Wine & Spirits', '["Beer","Wine","Spirits","Hard cider","Hard seltzer"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('household', 'Household', '["Kids & Baby Essentials","Pet Supplies","Paper & Plastic","Laundry","Dishwashing","Cleaning Supplies","Home D\u00e9cor"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('vitamins', 'Vitamins & Supplements', '["Vitamins & Supplements","Multivitamins","Probiotics & Gut","Immunity","Energy & Mood","Heart","Brain & Memory","Women''s Supplements","Children''s Vitamins & Supplements","Protein & Sports Nutrition","Beauty & Collagen","Superfoods","Greens & Seeds","Herbs & Homeopathy"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('pharmacy', 'Pharmacy', '["Medications","Prescriptions","Pain Relief","Cold & Flu","Cough","Allergy & Sinus","Digestive Health","Sleep Aids","First Aid","Eye & Ear Care"]');--> statement-breakpoint
INSERT INTO `sections` (`key`, `label`, `hints`) VALUES ('personal-care', 'Personal Care & Beauty', '["Bath & Body","Skin Care","Oral Care","Hair Care","Deodorants & Shave","Hand Soap & Sanitizers","Women''s Care","Baby & Child Care","Aromatherapy","Makeup & Fragrance"]');
