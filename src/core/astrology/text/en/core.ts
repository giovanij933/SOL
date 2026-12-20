/**
 * The reading's library, in English: the signs, the points, the houses, the angles and the
 * chart's balance. Written for this app from the tradition's common meanings (no text is
 * copied from any astrologer's book or software). Phrased as tendencies, never as fate, and
 * silent on health, money, death and the future.
 */

import type { ReadingText } from '../../reading';

export const SIGN_TEXT: ReadingText['signs'] = [
  {
    keywords: 'fire, cardinal: courage, directness, beginnings',
    style: 'a push to start things, act first and learn by doing.',
  },
  {
    keywords: 'earth, fixed: steadiness, the senses, patience',
    style: 'a wish to build something solid and enjoy it, slowly and for good.',
  },
  {
    keywords: 'air, mutable: curiosity, words, quickness',
    style: 'a restless mind that wants to know, connect and talk about everything.',
  },
  {
    keywords: 'water, cardinal: care, memory, belonging',
    style: 'a protective streak and a life centred on the people who feel like home.',
  },
  {
    keywords: 'fire, fixed: warmth, pride, self-expression',
    style: 'a need to create, to be seen, and to give generously from the heart.',
  },
  {
    keywords: 'earth, mutable: skill, analysis, service',
    style: 'a talent for detail, for improving things and for being useful.',
  },
  {
    keywords: 'air, cardinal: balance, partnership, fairness',
    style: 'a life lived through others, with a strong sense of what is fair and graceful.',
  },
  {
    keywords: 'water, fixed: intensity, depth, loyalty',
    style: 'strong feeling held under the surface, and a need to get to the truth.',
  },
  {
    keywords: 'fire, mutable: freedom, meaning, adventure',
    style: 'a hunger for wide horizons, big ideas and honest answers.',
  },
  {
    keywords: 'earth, cardinal: ambition, structure, responsibility',
    style: 'a long view, a sense of duty and the patience to climb.',
  },
  {
    keywords: 'air, fixed: independence, ideals, the group',
    style:
      'original thinking, a cause larger than oneself and a dislike of being told how to live.',
  },
  {
    keywords: 'water, mutable: imagination, empathy, the unseen',
    style: 'porous boundaries, a rich inner world and a pull towards compassion and art.',
  },
];

export const POINT_TEXT: ReadingText['points'] = {
  sun: {
    title: 'The Sun: identity and purpose',
    theme:
      'The Sun stands for the core self: what you are becoming, what gives you vitality, and ' +
      'where you want to shine.',
  },
  moon: {
    title: 'The Moon: feelings and needs',
    theme:
      'The Moon stands for the emotional life: instinctive reactions, what comforts you, how ' +
      'you care and want to be cared for, and the habits learned early.',
  },
  mercury: {
    title: 'Mercury: mind and voice',
    theme:
      'Mercury stands for how you think, learn, speak and write: the pace and style of the mind.',
  },
  venus: {
    title: 'Venus: love, taste and values',
    theme:
      'Venus stands for what you find beautiful, how you attract and relate, and what you ' +
      'value enough to keep.',
  },
  mars: {
    title: 'Mars: drive and desire',
    theme:
      'Mars stands for will and energy: how you go after what you want, assert yourself and ' +
      'handle anger and competition.',
  },
  jupiter: {
    title: 'Jupiter: growth and faith',
    theme:
      'Jupiter stands for expansion, generosity, optimism and belief: where life tends to open ' +
      'up, and where you may overdo it.',
  },
  saturn: {
    title: 'Saturn: structure and mastery',
    theme:
      'Saturn stands for limits, discipline, time and responsibility: where you feel tested, ' +
      'and where patient work earns real authority.',
  },
  uranus: {
    title: 'Uranus',
    theme:
      'Uranus stands for change, freedom and originality: where you break from convention ' +
      'and where life brings the unexpected.',
  },
  neptune: {
    title: 'Neptune',
    theme:
      'Neptune stands for imagination, ideals and dissolving boundaries: dreams, art, ' +
      'compassion, and the fog of illusion.',
  },
  pluto: {
    title: 'Pluto',
    theme:
      'Pluto stands for power and transformation: what must end so something new can begin, ' +
      'and the strength found in facing what is hidden.',
  },
  node: {
    title: 'The North Node',
    theme:
      'The North Node is where the Moon’s path crosses the Sun’s, going north. Astrologers ' +
      'read it as a direction of growth: unfamiliar at first, but rewarding. Its opposite, the ' +
      'South Node, is the comfortable habit to grow beyond.',
  },
};

/** "the house of …", completing "the 7th house, …". */
export const HOUSE_TEXT: ReadingText['houses'] = [
  'the house of self, body and first impressions',
  'the house of resources, possessions and self-worth',
  'the house of communication, siblings, neighbours and short journeys',
  'the house of home, family, roots and private life',
  'the house of creativity, play, romance and children',
  'the house of daily work, routines, service and health habits',
  'the house of partnership, marriage and open rivals',
  'the house of intimacy, shared resources and transformation',
  'the house of philosophy, higher learning, travel and belief',
  'the house of career, reputation and public life',
  'the house of friends, groups, hopes and the future',
  'the house of solitude, the unconscious, retreat and what is hidden',
];

export const ASCENDANT_TEXT: ReadingText['ascendant'] = [
  'Aries rising meets the world head-on. You tend to come across as direct, quick and energetic, someone who acts before others have finished talking. People may read you as bold or impatient; at your best you bring courage and a sense that things can start now.',
  'Taurus rising meets the world calmly. You tend to come across as steady, grounded and unhurried, with a quiet physical presence. People may find you reassuring, sometimes stubborn; you take your time and rarely do anything you do not mean.',
  'Gemini rising meets the world with curiosity. You tend to come across as lively, talkative and quick-witted, interested in everyone. People may see you as youthful and changeable; you make connections easily and keep conversations moving.',
  'Cancer rising meets the world with care. You tend to come across as gentle, receptive and protective, reading the mood of a room before you speak. People may find you warm and a little guarded; you open up once you feel safe.',
  'Leo rising meets the world warmly and visibly. You tend to come across as confident, expressive and generous, with a natural presence. People notice you; at your best you light up a room and make others feel welcome in it.',
  'Virgo rising meets the world carefully. You tend to come across as modest, observant and capable, someone who notices what needs doing. People may see you as reserved or exacting; they also learn they can rely on you.',
  'Libra rising meets the world gracefully. You tend to come across as charming, polite and easy to be with, attentive to how others feel. People may find you diplomatic and sometimes hard to pin down; you smooth the way wherever you go.',
  'Scorpio rising meets the world with reserve and intensity. You tend to come across as private, perceptive and magnetic, giving little away at first. People may find you hard to read; those you trust find you fiercely loyal.',
  'Sagittarius rising meets the world openly. You tend to come across as friendly, frank and optimistic, always ready for the next adventure. People may find you restless or blunt; they also enjoy your humour and sense of possibility.',
  'Capricorn rising meets the world with composure. You tend to come across as serious, capable and self-contained, older than your years when young. People may find you reserved; they respect your reliability, and your dry humour surprises them.',
  'Aquarius rising meets the world on its own terms. You tend to come across as independent, friendly but detached, and a little unusual. People may find you hard to categorise; you are drawn to ideas, causes and the people who share them.',
  'Pisces rising meets the world softly. You tend to come across as gentle, dreamy and sympathetic, absorbing the atmosphere around you. People may find you elusive or impressionable; they also feel understood by you without having to explain.',
];

export const MIDHEAVEN_TEXT: ReadingText['midheaven'] = [
  'With the Midheaven in Aries, you may want a public role where you lead, start things and compete. Work that lets you act independently and fast suits you better than waiting for permission.',
  'With the Midheaven in Taurus, you may want a public life built steadily, valued for reliability and tangible results. Work with things that last, with the senses or with resources can appeal.',
  'With the Midheaven in Gemini, you may want a public role that runs on words and ideas: teaching, writing, media, trade, anything with variety and contact. More than one career at once is not unusual.',
  'With the Midheaven in Cancer, you may want a public role that cares for others or builds a sense of belonging. You may be seen as protective and approachable, and your private life may shape your career.',
  'With the Midheaven in Leo, you may want recognition for something that is yours: a creation, a performance, leadership with heart. Work where you can be seen and be generous suits you.',
  'With the Midheaven in Virgo, you may want to be known for competence and usefulness. Skilled work, analysis, health, craft or service can appeal: your reputation grows from getting the details right.',
  'With the Midheaven in Libra, you may want a public role that brings people together: partnership, negotiation, law, design, the arts. You may be seen as fair and agreeable, and work best in collaboration.',
  'With the Midheaven in Scorpio, you may want work with depth: research, investigation, psychology, crisis, anything that gets beneath the surface. You may be seen as formidable and discreet.',
  'With the Midheaven in Sagittarius, you may want a public role tied to meaning: teaching, publishing, law, travel, ideas that reach far. You may be seen as principled and enthusiastic.',
  'With the Midheaven in Capricorn, you may want to build a lasting position and carry real responsibility. Ambition tends to be strong and patient; authority may come later, and stay.',
  'With the Midheaven in Aquarius, you may want work that changes things: technology, science, reform, communities. You may be seen as an innovator or an outsider, and do best with freedom.',
  'With the Midheaven in Pisces, you may want work that serves an ideal: the arts, healing, spirituality, care. The path may wander; you may be seen as compassionate and imaginative.',
];

export const RETROGRADE_TEXT: ReadingText['retrograde'] = {
  mercury:
    'Mercury was retrograde, moving backwards against the stars as seen from Earth. Astrologers read this as a mind that turns inward: thinking things over more than once, preferring to reflect before speaking, and often seeing what others missed.',
  venus:
    'Venus was retrograde. Astrologers read this as values and affections that are worked out privately and in your own way, sometimes slow to trust, often unconventional in taste.',
  mars: 'Mars was retrograde. Astrologers read this as energy that is held back and directed inward: you may consider before acting, and your drive may show more in persistence than in attack.',
  jupiter:
    'Jupiter was retrograde. Astrologers read this as a personal, inward faith: growth comes through your own understanding rather than received belief.',
  saturn:
    'Saturn was retrograde. Astrologers read this as standards you set yourself, often strict ones: authority is something you earn from within rather than accept from outside.',
  uranus:
    'Uranus was retrograde, as it is for about five months each year; astrologers say its independence works more inwardly.',
  neptune:
    'Neptune was retrograde, as it is for about five months each year; astrologers say its imagination turns more inward.',
  pluto:
    'Pluto was retrograde, as it is for about five months each year; astrologers say its changes work more privately.',
};

export const ASPECT_KIND_TEXT: ReadingText['aspectKinds'] = {
  conjunction: 'A conjunction (together) fuses two planets: their themes act as one.',
  sextile: 'A sextile (60°) is an opportunity: an easy link that pays when used.',
  square: 'A square (90°) is friction: a tension that pushes you to act and grow.',
  trine: 'A trine (120°) is harmony: a gift that comes naturally, sometimes taken for granted.',
  opposition:
    'An opposition (180°) is a polarity: two needs pulling apart, often met through other people.',
};

export const ELEMENT_TEXT: ReadingText['elements'] = {
  fire: {
    strong:
      'Fire is strong in your chart: enthusiasm, spontaneity and confidence come easily. You are moved by inspiration and may run ahead of the practical details.',
    weak: 'Fire is scarce in your chart: enthusiasm may need a reason, and confidence may be built rather than assumed. You may draw energy from more fiery people.',
  },
  earth: {
    strong:
      'Earth is strong in your chart: practical sense, patience and attention to what is real. You tend to trust what you can see and build.',
    weak: 'Earth is scarce in your chart: routines, money and the body may need deliberate attention. Ideas and feelings can run ahead of what is practical.',
  },
  air: {
    strong:
      'Air is strong in your chart: ideas, conversation and perspective matter a great deal. You tend to understand life by thinking and talking it through.',
    weak: 'Air is scarce in your chart: you may trust experience and feeling over theory, and find it harder to step back and be detached.',
  },
  water: {
    strong:
      'Water is strong in your chart: feeling, intuition and empathy run deep. You tend to know things by sensing them, and need emotional honesty.',
    weak: 'Water is scarce in your chart: feelings may be handled at a distance, or expressed through action and ideas rather than words of the heart.',
  },
};

export const MODALITY_TEXT: ReadingText['modalities'] = {
  cardinal: {
    strong:
      'Most of your chart is in cardinal signs: you are an initiator, quick to start and to take charge. Finishing may need more effort than beginning.',
    weak: 'Few cardinal signs: you may prefer to join or refine what others have begun rather than be the first to start.',
  },
  fixed: {
    strong:
      'Most of your chart is in fixed signs: you are steady, loyal and persistent, slow to change course once decided. Your strength is staying power.',
    weak: 'Few fixed signs: you adapt easily, and may need to work at seeing things through.',
  },
  mutable: {
    strong:
      'Most of your chart is in mutable signs: you are flexible, curious and adaptable, comfortable with change. Commitment and focus may take deliberate work.',
    weak: 'Few mutable signs: change may feel unsettling, and adapting quickly takes effort.',
  },
};

export const STELLIUM_TEXT =
  'A cluster like this concentrates the chart: its themes are a large part of your life.';

export const GENERATIONAL_TEXT =
  'The outer planets move slowly, years in each sign, so their signs describe a generation ' +
  'more than a person. Their houses, which depend on the birth time, show where in your own ' +
  'life those collective currents are felt.';

export const ABOUT_TEXT: ReadingText['about'] = [
  'This reading follows the Western astrological tradition. It is assembled from short texts written for this app, one for each placement in your chart; the positions behind it are computed from the same ephemerides as the rest of Orrery, to arcseconds.',
  'Astrology is a cultural tradition, not a science. Controlled tests, such as Shawn Carlson’s double-blind study (Nature, 1985), found that astrologers could not match charts to people better than chance. Readings feel personal largely because they describe what is true of most people (the Barnum or Forer effect). Read it as a mirror for reflection, not as a description of who you must be.',
  'Nothing here predicts events, health, money or relationships, and none of it should guide important decisions.',
];
