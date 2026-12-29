// Things to do together. Each one has a place in the world (and a pin on the map) and plays as a shared scene.
// `face` is the way the two of you look, in radians (0 = south, towards +z); the camera films from behind or in front.
import type { BiomeId } from './biomes';
import type { ItemId } from './items';
export type ActivityId = 'sunset' | 'picnic' | 'stars' | 'fishing' | 'lanterns' | 'campfire' | 'leaves' | 'snowman';
export interface Activity { id: ActivityId; name: string; verb: string; icon: string; biome: BiomeId; x: number; z: number; face: number; from: 'behind' | 'front'; tod?: [number, number]; blurb: string; gives?: Partial<Record<ItemId, number>> }
export const ACTIVITIES: Activity[] = [
  { id: 'sunset', name: 'Sunset Beach', verb: 'Watch the sunset', icon: '🌅', biome: 'lagoon', x: -3, z: 71.5, face: 0, from: 'behind', tod: [0.585, 0.7], blurb: 'Sit on the blanket and watch the sun go down.' },
  { id: 'picnic', name: 'Picnic Meadow', verb: 'Have a picnic', icon: '🧺', biome: 'prairie', x: -17.5, z: 4.5, face: Math.PI / 4, from: 'front', blurb: 'Share a basket. Fills your energy.' },
  { id: 'stars', name: 'Stargazing Ledge', verb: 'Count the stars', icon: '✨', biome: 'cliffs', x: -8, z: -63, face: Math.PI, from: 'behind', tod: [0.84, 0.88], blurb: 'The clearest night sky on the map.' },
  { id: 'fishing', name: 'Two-Rod Cove', verb: 'Fish together', icon: '🎣', biome: 'lagoon', x: 9.4, z: 57, face: -Math.PI / 2, from: 'behind', blurb: 'Bring one fishing rod. Two people catch more.', gives: { fish: 3, pearl: 1 } },
  { id: 'lanterns', name: 'Wish Lantern Hill', verb: 'Release lanterns', icon: '🏮', biome: 'sakura', x: 44.5, z: -6, face: 0, from: 'behind', tod: [0.73, 0.76], blurb: 'Send two glowing lanterns up over the grove.' },
  { id: 'campfire', name: 'Whisper Campfire', verb: 'Sit by the fire', icon: '🔥', biome: 'azure', x: -43, z: -13, face: Math.PI / 4, from: 'front', tod: [0.8, 0.83], blurb: 'Warm up and toast marshmallows.' },
  { id: 'leaves', name: 'Leaf Pile', verb: 'Throw leaves', icon: '🍂', biome: 'amber', x: 46, z: 47, face: Math.PI / 4, from: 'front', blurb: 'A pile of leaves, and nobody to stop you.' },
  { id: 'snowman', name: 'Snowman Field', verb: 'Build a snowman', icon: '⛄', biome: 'frost', x: -47, z: -46, face: Math.PI / 4, from: 'front', blurb: 'He needs a scarf and a carrot.' },
];
export const MEADOW = { x: -7, z: -17 };   // where wildflowers grow thick: pick five and tie a bouquet
export const activity = (id: string) => ACTIVITIES.find((a) => a.id === id);
export const BOUQUET_FLOWERS = 5;
