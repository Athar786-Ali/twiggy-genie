import { closeDb, getDb } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';

const db = getDb();
const stats = seedDatabase(db);
console.log(
  `Seeded Twiggy DB: ${stats.restaurants} restaurants, ${stats.dishes} dishes (demo user created: ${stats.demoUserCreated})`,
);
closeDb();
