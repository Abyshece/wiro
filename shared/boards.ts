import { CITIES, type City } from './cities.ts'

/** `fresh` counts questions and polls since this person last visited. Only members get it. */
export type BoardInfo = { id: string; here: number; members: number; asked: number; joined: boolean; fresh: number }

/** The boards people choose from, besides the cities. The id is in links, so don't change one once it's in use. */
export const BOARDS = [
  { id: 'world', icon: '🌍', name: 'World', hint: 'Everyone, about anything', color: '#FFE58A' },
  { id: 'random', icon: '🎲', name: 'Random', hint: 'Whatever fits nowhere else', color: '#E3E5EA' },
  { id: 'hobbies', icon: '🧶', name: 'Hobbies & crafts', hint: 'Show what you make, grow, fix or collect', color: '#FFC59E' },
  { id: 'startups', icon: '🚀', name: 'Startups & ideas', hint: 'Pitch it, find a co-founder, get honest feedback', color: '#A9D4FF' },
  { id: 'tech', icon: '🤖', name: 'Tech & AI', hint: 'What are you building, and what is broken?', color: '#C9B8FF' },
  { id: 'art', icon: '🎨', name: 'Art & design', hint: 'Practice, share your work, ask what others think', color: '#FFB3C7' },
  { id: 'study', icon: '📚', name: 'Study hall', hint: 'Stuck on homework or a language? Draw the problem', color: '#D9EE94' },
  { id: 'music', icon: '🎧', name: 'Music & film', hint: 'What should everyone hear or watch next?', color: '#FFB3C7' },
  { id: 'games', icon: '🎮', name: 'Games & sport', hint: 'Invent a game, find players, settle debates', color: '#A8E6CF' },
  { id: 'food', icon: '🍜', name: 'Food & travel', hint: 'What to eat and where to go, from people who live there', color: '#FFC59E' },
  { id: 'pets', icon: '🐾', name: 'Pets & animals', hint: 'Draw your pet. Bad drawings welcome', color: '#A8E6CF' },
  { id: 'books', icon: '📖', name: 'Books & writing', hint: 'Share a line, find a book, finish a story together', color: '#FFE58A' },
  { id: 'fitness', icon: '🏃', name: 'Health & fitness', hint: 'Find a routine, a running partner or a push', color: '#D9EE94' },
  { id: 'life', icon: '💬', name: 'Life & advice', hint: 'Ask strangers what you can’t ask friends', color: '#A9D4FF' },
]
/** The card that leads to every city's board. */
export const CITY_CARD = { icon: '🏙️', name: 'Cities', hint: 'Pick your city and see who else is there', color: '#C9B8FF' }
export const cityBoard = (city: City) => `city-${city.id}`

const known: Map<string, { id: string; icon: string; name: string; hint: string; color: string; city?: City }> = new Map([
  ...BOARDS.map((b) => [b.id, b] as const),
  ...CITIES.map((city) => [cityBoard(city), { id: cityBoard(city), icon: '📍', name: city.name, hint: `What’s going on in ${city.name}${city.country === city.name ? '' : `, ${city.country}`}?`, color: CITY_CARD.color, city }] as const),
])
export const boardOf = (id: string) => known.get(id)
