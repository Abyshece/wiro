/**
 * One a day for each board, in order, then round again. All cities share `city`. Change the words freely; the day a prompt was used is
 * remembered separately.
 */
export const PROMPTS: Record<string, string[]> = {
  world: [
    'Draw your breakfast', 'Draw the view from your window', 'Draw a cat, badly', 'Draw your favourite snack', 'Draw how you feel right now',
    'Draw a house you’d love to live in', 'Draw an animal wearing a hat', 'Draw the weather where you are', 'Draw your shoes', 'Draw something round',
    'Draw a monster who is actually nice', 'Draw your dream holiday', 'Draw a fish with a job', 'Draw what’s on your desk', 'Draw a flower that doesn’t exist',
    'Draw your country without its name', 'Draw a robot doing chores', 'Draw a tiny island', 'Draw your favourite song', 'Draw a dog on wheels',
    'Draw something with your eyes closed', 'Draw a snack for a giant', 'Draw your morning in one picture', 'Draw a bird with great hair', 'Draw a treehouse',
    'Draw an ice cream nobody has tried', 'Draw a very long animal', 'Draw your hero', 'Draw what’s under the sea', 'Draw a vegetable with a face',
    'Draw a spaceship for your family', 'Draw the best thing you ate this week', 'Draw a dinosaur at a party', 'Draw your street', 'Draw something you lost',
    'Draw a hat for a snail', 'Draw a self-portrait in ten lines', 'Draw a castle for one person', 'Draw your favourite smell', 'Draw a cloud that looks like something',
    'Draw a new flag for the world', 'Draw a penguin somewhere warm', 'Draw a cup of something', 'Draw your childhood toy', 'Draw a bridge between two odd places',
    'Draw the moon’s day off', 'Draw a vehicle with too many wheels', 'Draw a plant in a strange pot', 'Draw what music looks like', 'Draw a dragon who is afraid of fire',
    'Draw your lunch', 'Draw a secret door', 'Draw an octopus with hobbies', 'Draw something that makes you laugh', 'Draw a pizza with your toppings',
    'Draw a creature from two animals', 'Draw your favourite place to sit', 'Draw a message in a bottle', 'Draw a birthday cake for a stranger', 'Draw what tomorrow looks like',
  ],
  random: [
    'Draw the first thing you see', 'Draw a face in under ten seconds', 'Draw something using only circles', 'Draw a word without writing it',
    'Draw with your other hand', 'Draw a door and what’s behind it', 'Draw a secret map', 'Draw something upside down',
    'Draw a very unhelpful sign', 'Continue the drawing next to yours',
  ],
  hobbies: [
    'Draw what you’re making right now', 'Draw your favorite tool', 'Draw your collection', 'Draw the mess on your workbench',
    'Draw something you grew', 'Draw a project you never finished', 'Draw a hobby nobody has invented', 'Draw something you repaired',
    'Draw your next project', 'Draw what got you started',
  ],
  startups: [
    'Draw your idea as a sandwich', 'Pitch your idea in one picture', 'Draw the problem you wish someone would fix', 'Draw your first customer',
    'Draw a logo for a terrible company', 'Draw how your idea makes money', 'Draw your week as a founder', 'Draw an app your grandmother would use',
    'Draw the future of shopping', 'Draw what success looks like',
  ],
  tech: [
    'Draw how the internet works', 'Draw your desk setup', 'Draw a robot’s day off', 'Draw the bug that ruined your week',
    'Draw a computer from 2060', 'Draw an app icon that shouldn’t exist', 'Draw what the cloud looks like', 'Draw a useful robot',
    'Draw your code as a building', 'Draw a password nobody would guess',
  ],
  art: [
    'Draw your hand', 'Draw one object in one line', 'Draw a chair from an odd angle', 'Draw with only two colors',
    'Draw light and shadow', 'Draw a poster for your day', 'Draw a face without lifting the pen', 'Draw a pattern that could repeat',
    'Redraw a famous painting', 'Draw something soft',
  ],
  study: [
    'Explain something you learned today', 'Draw a word in a language you’re learning', 'Draw how a volcano works', 'Draw a historical moment',
    'Draw a math idea without numbers', 'Draw your study snacks', 'Draw how something in your body works', 'Draw a map from memory',
    'Draw a tip that helps you remember', 'Draw the solar system',
  ],
  music: [
    'Draw the last song you heard', 'Draw a film in three pictures', 'Draw an album cover', 'Draw your favorite instrument',
    'Draw a scene everyone will recognize', 'Draw a band of animals', 'Draw a villain having a nice day', 'Draw what bass sounds like',
    'Draw a ticket to your dream concert', 'Draw a new ending',
  ],
  games: [
    'Draw a new playing card', 'Draw your favorite game without naming it', 'Invent a sport', 'Draw a level for someone else to finish',
    'Draw a trophy for something silly', 'Draw a boss you’d be scared to fight', 'Draw your team’s new mascot', 'Draw a maze',
    'Draw your winning moment', 'Draw a board game for two',
  ],
  food: [
    'Draw your breakfast', 'Draw a dish from where you live', 'Draw the best thing you ate on a trip', 'Draw a postcard from your town',
    'Draw a sandwich nobody has made', 'Draw what’s in your fridge', 'Draw a market stall', 'Draw a suitcase for one day',
    'Draw your comfort food', 'Draw a street you’ll never forget',
  ],
  pets: [
    'Draw a cat, badly', 'Draw your pet’s favorite spot', 'Draw a dog in a job interview', 'Draw an animal you’ve never seen',
    'Draw what your pet thinks about', 'Draw a pet for a giant', 'Draw a bird with great hair', 'Draw two animals who are friends',
    'Draw a pet with a hat', 'Draw the pet you want',
  ],
  life: [
    'Draw how you feel today', 'Draw a small win', 'Draw the best advice you ever got', 'Draw what helps on a bad day',
    'Draw someone you’re thankful for', 'Draw your perfect Sunday', 'Draw what you’d tell your younger self', 'Draw something you let go of',
    'Draw your morning', 'Draw a kind message for a stranger',
  ],
  books: [
    'Draw the book you’re reading as one object', 'Draw a character everyone will recognize', 'Write a story in six words', 'Draw a cover for your life story',
    'Draw your reading spot', 'Draw the villain’s breakfast', 'Continue the story next to yours', 'Draw a place from a book',
    'Draw a word you love', 'Draw a bookmark',
  ],
  fitness: [
    'Draw your route', 'Draw how you feel after a workout', 'Draw your worst exercise face', 'Draw a trophy for getting off the sofa',
    'Draw your water bottle’s inner life', 'Draw your lucky shoes', 'Draw a stretch and let others try it', 'Draw your goal for this month',
    'Draw a rest day', 'Draw a new Olympic event',
  ],
  city: [
    'Draw your favorite spot in the city', 'Draw the view from your window', 'Draw what tourists always miss', 'Draw the food this city is known for',
    'Draw your way home', 'Draw the weather today', 'Draw a landmark from memory', 'Draw something you’d change here',
    'Draw a postcard to send from here', 'Draw the best place to sit', 'Draw your neighborhood as an animal', 'Draw the sound of this city',
  ],
}
