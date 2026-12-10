-- Saavedra's menu (from the website menu file). Recipes start empty; the
-- description is shown as a component checklist in the recipe builder.
INSERT INTO recipes (name, kind, menu_section, description, menu_price, yield_qty, yield_unit, sort_order, tags) VALUES
  ('Bacon Parm',              'menu', 'sandwiches', 'Beef patty, caramelized onions, bacon, secret slop, fresh parm, homemade bun', 13, 1, 'each', 1, '{}'),
  ('La Tortuga',              'menu', 'sandwiches', 'Prosciutto, guacamole, fried egg, peppercheese, pickled jalapeños, fresh parm, red onion, cilantro, chipotle sauce, homemade bun', 12, 1, 'each', 2, '{}'),
  ('Banh Mi Burger',          'menu', 'sandwiches', 'Char sui pork patty, cucumber, do chua, pickled ginger, peppercheese, cilantro, umami mayo, homemade bun', 11, 1, 'each', 3, '{}'),
  ('Sloppy José',             'menu', 'sandwiches', 'Birria beef, queso fresco, cilantro, pickled jalapeños, caramelized onions, chipotle mayo, homemade bun', 14, 1, 'each', 4, '{}'),
  ('Caesar Sandwich',         'menu', 'sandwiches', 'Grilled chicken thigh, romaine, fresh parm, confit garlic mayo, black pepper, caesar dressing, homemade bun', 12, 1, 'each', 5, '{}'),
  ('Butter Chicken Sandwich', 'menu', 'sandwiches', 'Indian butter chicken, pickled jalapeños, red onion, fresh parm, cilantro, kashmiri mayo, homemade bun', 14, 1, 'each', 6, '{}'),

  ('Make it a combo',         'menu', 'combo', 'Add a refreshing cup of Ruth''s Mint Tea and a 1/2 pint of ice cream to any sandwich order', 5, 1, 'each', 1, '{}'),

  ('Ruth''s Mint Tea',        'menu', 'refreshments', NULL, 3, 1, 'each', 1, '{}'),
  ('Lemonade',                'menu', 'refreshments', NULL, 4, 1, 'each', 2, '{}'),
  ('Chicha Morada',           'menu', 'refreshments', NULL, 5, 1, 'each', 3, '{}'),

  ('Julia''s Joe',                  'menu', 'ice_cream', 'Chai espresso ice cream with cinnamon and spices', NULL, 1, 'each', 1, '{}'),
  ('Cocoa Cookie Calamity',         'menu', 'ice_cream', 'Chocolate ice cream with roasted pecans and chocolate chip cookie chunks', NULL, 1, 'each', 2, '{}'),
  ('Tristan''s Biscuits',           'menu', 'ice_cream', 'Strawberry lemon ice cream with toasted honey butter biscuit bits', NULL, 1, 'each', 3, '{}'),
  ('Cherry-Shable Cappuccino Chip', 'menu', 'ice_cream', 'Cherry espresso ice cream with chocolate chips and chunks of dark cherries', NULL, 1, 'each', 4, '{}'),
  ('Mint Chimp',                    'menu', 'ice_cream', 'Banana mint ice cream with dark chocolate covered walnut bits', NULL, 1, 'each', 5, '{}'),
  ('Rhubarbara',                    'menu', 'ice_cream', 'Vanilla cheesecake ice cream with rhubarb jam and graham cracker bits', NULL, 1, 'each', 6, '{}'),
  ('Phi Phi Pho Phum',              'menu', 'ice_cream', 'Coconut ice cream with turmeric, lemongrass, kaffir lime, and galangal', NULL, 1, 'each', 7, '{"Dairy free"}'),
  ('Zebra Milk',                    'menu', 'ice_cream', 'Vanilla-ish ice cream', NULL, 1, 'each', 8, '{"Contains squid ink"}'),
  ('Gary''s Lemon Berry',           'menu', 'ice_cream', 'Lemon ice cream with tart blueberry jam', NULL, 1, 'each', 9, '{}'),
  ('Sid''amon Shuffle',             'menu', 'ice_cream', 'Buttery cinnamon spice ice cream with hunks of cinnamon roll', NULL, 1, 'each', 10, '{}'),
  ('Mocha''tezuma Madness',         'menu', 'ice_cream', 'Chocolate espresso ice cream with cayenne pepper and dulce de leche brownie bites', NULL, 1, 'each', 11, '{}'),
  ('Blueberry Buffoon',             'menu', 'ice_cream', 'Cinnamon ice cream with tart blueberry jam and cinnamon streusel bits', NULL, 1, 'each', 12, '{}'),
  ('Flo State',                     'menu', 'ice_cream', 'Angel food cake ice cream with angel food cake chunks', NULL, 1, 'each', 13, '{}'),
  ('Monkey Mode',                   'menu', 'ice_cream', 'Banana ice cream with bits of banana bread and a salted caramel swirl', NULL, 1, 'each', 14, '{}'),
  ('Mosquito Bite',                 'menu', 'ice_cream', 'Mango lime ice cream with chili arbol and mango jam', NULL, 1, 'each', 15, '{}'),
  ('Turkish Delight',               'menu', 'ice_cream', 'Chocolate espresso ice cream with apricots, toasted almonds, and dark chocolate flakes', NULL, 1, 'each', 16, '{}'),
  ('Carrot Cake Conundram',         'menu', 'ice_cream', 'Spiced ice cream with cream cheese carrot cake bits', NULL, 1, 'each', 17, '{}'),
  ('Honest Jason',                  'menu', 'ice_cream', 'Pure grape sorbet', NULL, 1, 'each', 18, '{"Sorbet"}');
