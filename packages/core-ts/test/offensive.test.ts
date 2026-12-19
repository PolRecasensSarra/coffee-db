import { describe, expect, it } from 'vitest';
import { findOffensive, offensiveTextsOf } from '../src/offensive.ts';

const FOUND: readonly (readonly [string, string[]])[] = [
  ['Café de MIERDA', ['mierda']],
  ['p u t a', ['puta']],
  ['h1j0 d3 put4', ['hijo de puta']],
  ['fuuuuck this', ['fuck']],
  ['Gilipollas', ['gilipoll']],
  ['Puto amo', ['puto']],
  ['Hijo de puta', ['hijo de puta']],
  ['merdeeee', ['merde']],
  ['Blend Coño', ['coño']],
  ['Pepe M1erda', ['mierda']],
  ['Me cago en todo', ['me cago en']],
  ['Fill de puta', ['fill de puta']],
  ['shit-coffee', ['shit']],
  ['merda!!', ['merda']],
  ['sh!t', ['shit']],
];

const CLEAN = [
  'Chocolate con leche',
  'Té negro',
  'Chocolate con leche, cacao y lemongrass',
  'Cacao nibs',
  'São Paulo, Alta Mogiana',
  'Johan Vergara',
  'Boconó Specialty Coffee',
  'El Panal',
  'Buesaco, Nariño',
  'Pistacho',
  'Acconcharcas, Valle de Incahuasi, Cusco',
  'Montañas centrales de Kenia',
  'Limonada',
  'Cassis',
  'Scunthorpe',
  'Concha',
  'coñac',
  'assassin',
  'Dick Smith farm',
  'Shitake',
  'Kenya AA',
  'Altitud 1950 m',
  'hola!',
  'A.S.S',
];

describe('findOffensive', () => {
  it.each(FOUND)('%s', (text, expected) => {
    expect(findOffensive([text])).toEqual(expected);
  });

  it.each(CLEAN)('%s finds nothing', (text) => {
    expect(findOffensive([text])).toEqual([]);
  });

  it('looks in every text', () => {
    expect(findOffensive(['limpio', 'una mierda'])).toEqual(['mierda']);
    expect(findOffensive([])).toEqual([]);
  });

  it('returns at most 5 words', () => {
    expect(findOffensive(['mierda puta cabron joder polla zorra'])).toHaveLength(5);
  });
});

describe('offensiveTextsOf', () => {
  const coffee = {
    name: 'Name',
    roaster: { name: 'Roaster name' },
    description: 'Description',
    productUrl: 'https://example.com/coffee',
    edition: 'Edition',
    importer: 'Importer',
    roasterNotes: ['Note 1', 'Note 2'],
    origins: [
      {
        countryCode: 'CO' as const,
        region: 'Region',
        producer: 'Producer',
        washingStation: 'Station',
        harvest: 'Harvest',
        processDetail: 'Detail',
        varieties: ['Variety 1', 'Variety 2'],
      },
    ],
  };

  it('gathers every free text', () => {
    expect(offensiveTextsOf(coffee)).toEqual([
      'Name',
      'Roaster name',
      'Description',
      'https://example.com/coffee',
      'Edition',
      'Importer',
      'Note 1',
      'Note 2',
      'Region',
      'Producer',
      'Station',
      'Harvest',
      'Detail',
      'Variety 1',
      'Variety 2',
    ]);
  });

  it('skips a roaster that is only an id, and what is missing', () => {
    expect(offensiveTextsOf({ name: 'Name', roaster: { id: '0190a0a0-0000-7000-8000-000000000000' } })).toEqual(['Name']);
    expect(offensiveTextsOf({})).toEqual([]);
  });
});
