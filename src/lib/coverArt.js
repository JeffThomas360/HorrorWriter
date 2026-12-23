/**
 * The site's pictures. Every one is a real work, out of copyright, stored in
 * public/art/. They are credited on /about/#art, which reads this list.
 */
export const ART = {
  nightmare: { src: '/art/nightmare.webp', small: '/art/nightmare-sm.webp', w: 1800, h: 1415, title: 'The Nightmare', artist: 'Henry Fuseli', year: '1781', source: 'https://commons.wikimedia.org/wiki/File:Johann_Heinrich_F%C3%BCssli_-_The_Nightmare_55.5.A-d1-2019-04-15.jpg' },
  isle: { src: '/art/isle.webp', small: '/art/isle-sm.webp', w: 1800, h: 939, title: 'Isle of the Dead', artist: 'Arnold Böcklin', year: '1883', source: 'https://commons.wikimedia.org/wiki/File:Arnold_B%C3%B6cklin_-_Die_Toteninsel_III_(Alte_Nationalgalerie,_Berlin).jpg' },
  vampire: { src: '/art/vampire.webp', w: 1100, h: 901, title: 'Vampire', artist: 'Edvard Munch', year: '1895', source: 'https://commons.wikimedia.org/wiki/File:Edvard_Munch_-_Vampire_(1895)_-_Google_Art_Project.jpg' },
  eye: { src: '/art/eye.webp', title: 'The Eye, Like a Strange Balloon, Moves Towards Infinity', artist: 'Odilon Redon', year: '1882', source: 'https://www.artic.edu/artworks/79332' },
  bell: { src: '/art/bell.webp', title: 'A Mask Sounds the Funeral Knell', artist: 'Odilon Redon', year: '1882', source: 'https://www.artic.edu/artworks/79336' },
  reason: { src: '/art/reason.webp', title: 'The Sleep of Reason Produces Monsters', artist: 'Francisco de Goya', year: '1799', source: 'https://www.artic.edu/artworks/44743' },
  horsemen: { src: '/art/horsemen.webp', title: 'The Four Horsemen of the Apocalypse', artist: 'Albrecht Dürer', year: '1498', source: 'https://www.artic.edu/artworks/55330' },
  lovers: { src: '/art/lovers.webp', title: 'Lovers Surprised by Death', artist: 'Hans Burgkmair', year: '1510', source: 'https://www.artic.edu/artworks/147064' },
  prison: { src: '/art/prison.webp', title: 'The Lion Bas-Reliefs, from Imaginary Prisons', artist: 'Giovanni Battista Piranesi', year: '1761', source: 'https://www.artic.edu/artworks/7353' },
  angel: { src: '/art/angel.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  death: { src: '/art/death.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  tower: { src: '/art/tower.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  graves: { src: '/art/graves.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  door: { src: '/art/door.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  ghost: { src: '/art/ghost.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
  curtain: { src: '/art/curtain.webp', title: 'The Raven, plate', artist: 'Gustave Doré', year: '1884', source: 'https://www.gutenberg.org/ebooks/17192' },
}

/** The engravings that can print on a story's cover: everything but the three paintings. */
const PLATES = Object.keys(ART).filter((k) => !['nightmare', 'isle', 'vampire'].includes(k))

/** 32-bit FNV-1a hash of a string. */
function hashString(str) {
  let h = 0x811c9dc5
  for (const ch of String(str ?? '')) {
    h ^= ch.codePointAt(0)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The engraving on a story's cover. Seeded by the story's id, so it never changes. */
export function coverPlate(storyId) {
  return ART[PLATES[hashString(storyId) % PLATES.length]]
}
