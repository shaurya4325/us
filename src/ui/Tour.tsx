// Short picture tutorials: one card at a time, a picture and two lines. Each plays once per player.
import { motion } from 'framer-motion';
import { useState } from 'react';
import type { Who } from '../config/people';
import { spring } from './shell';
import { sound } from '../world/sound';

/** true when the main pointer is a mouse: the PC build shows keys, phones show thumbs */
export const PC = matchMedia('(hover: hover) and (pointer: fine)').matches;
interface Card { img: string; title: string; text: string; pc?: string }
export const TOURS: Record<'world' | 'bar', Card[]> = {
  world: [
    { img: 'explore', title: 'Your own little world', text: 'Move with the round pad and jump with the arrow button. Deep water? Just walk in and swim.', pc: 'Move with WASD, jump with Space. Deep water? Just walk in and swim.' },
    { img: 'gather', title: 'Gather', text: 'Stand by a tree or rock and press the big button. It changes to fit: Chop, Mine, Fish.', pc: 'Stand by a tree or rock and press E. The big button always shows what E will do.' },
    { img: 'build', title: 'Craft and build', text: 'Make tools at the crafting table by the camp. Then build your first room on the house plot.' },
    { img: 'together', title: 'Better together', text: 'Tap the heart for hugs, dances and more. Harvest side by side and you both get double.', pc: 'Press Q for hugs, dances and more. Harvest side by side and you both get double.' },
    { img: 'map', title: 'Find things to do', text: 'Open the map to see both of you, and places for sunsets, picnics, fishing and more.', pc: 'Press M for the map: both of you, and places for sunsets, picnics, fishing and more.' },
  ],
  bar: [
    { img: 'pouch', title: 'This is your pouch', text: 'Everything either of you gathers lands here, on both screens.' },
    { img: 'bar', title: 'Put things on your bar', text: 'Tap an item. Seven slots appear: tap the one where you want it. New tools go there by themselves.' },
    { img: 'hold', title: 'Hold it, then use it', text: 'Tap a slot to hold it. The big button changes to match: place, eat, gift or mine.', pc: 'Press 1 to 7 to hold a slot, then E to use it: place, eat, gift or mine.' },
  ],
};
const key = (me: Who, id: string) => `us:tour:${me}:${id}`;
export const tourSeen = (me: Who, id: keyof typeof TOURS) => !!localStorage.getItem(key(me, id));

export function Tour({ id, me, onDone }: { id: keyof typeof TOURS; me: Who; onDone: () => void }) {
  const [i, setI] = useState(0), cards = TOURS[id], c = cards[i], last = i === cards.length - 1;
  const done = () => { localStorage.setItem(key(me, id), '1'); sound('close'); onDone(); };
  return (
    <div className="tour-bg">
      <motion.section className="tour" role="dialog" aria-label={c.title} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
        <img key={c.img} src={`${import.meta.env.BASE_URL}tutorial/${c.img}.webp`} alt="" />
        <div className="tour-body">
          <h2>{c.title}</h2>
          <p>{PC && c.pc ? c.pc : c.text}</p>
          <div className="tour-dots" aria-label={`Card ${i + 1} of ${cards.length}`}>{cards.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
          <div className="row">
            {!last && <button className="btn ghost" onClick={done}>Skip</button>}
            <button className="btn grow" onClick={() => { if (last) done(); else { setI(i + 1); sound('tick'); } }}>{last ? 'Start' : 'Next'}</button>
          </div>
        </div>
      </motion.section>
    </div>
  );
}
