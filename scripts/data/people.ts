import type { PersonSeed } from '../lib/notion.js';

/** Invented staff of the invented company "Lumen Harbor". Used by the demo data and evals. */
export const demoPeople: readonly PersonSeed[] = [
  {
    name: 'Olena Hrytsak',
    aliases: ['Олена', 'Лєна', 'Olena', 'Olena H.', 'Олена Грицак'],
    role: 'Product manager',
  },
  {
    name: 'Taras Melnychuk',
    aliases: ['Тарас', 'Taras', 'Taras M.', 'Тарас Мельничук'],
    role: 'Backend engineer',
  },
  {
    name: 'Iryna Sydorenko',
    aliases: ['Ірина', 'Іра', 'Iryna', 'Ira', 'Ірина Сидоренко'],
    role: 'Designer',
  },
  {
    name: 'Mark Dolan',
    aliases: ['Mark', 'Марк', 'Mark D.'],
    role: 'Sales lead',
  },
  {
    name: 'Sofia Lane',
    aliases: ['Sofia', 'Sophie', 'Софія', 'Соня'],
    role: 'QA engineer',
  },
];
