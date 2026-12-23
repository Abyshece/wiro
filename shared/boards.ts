/** `fresh` counts questions and polls since this person last visited. Only members get it. */
export type BoardInfo = { id: string; here: number; members: number; asked: number; joined: boolean; fresh: number }

/** The boards people choose from. The id is in links, so don't change one once it's in use. */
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
  { id: 'life', icon: '💬', name: 'Life & advice', hint: 'Ask strangers what you can’t ask friends', color: '#A9D4FF' },
]
export type BoardId = string
export const boardOf = (id: BoardId) => BOARDS.find((b) => b.id === id)
