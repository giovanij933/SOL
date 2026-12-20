/**
 * The aspects between the ten planets, by pair and by family: conjunction, flowing (trine,
 * sextile) and tense (square, opposition). Written for this app; see core.ts. Some
 * combinations cannot occur (Mercury and Venus never stray far from the Sun), but every
 * pair carries all three so the library is complete.
 */

import type { ReadingText } from '../../reading';

const GEN = 'Slow planets, so this aspect is shared by many people born within a few years; ';

export const ASPECT_TEXT: ReadingText['aspects'] = {
  'sun-moon': {
    conjunction:
      'Born near a new Moon: will and feeling point the same way. You tend to be single-minded and self-contained, sure of what you want.',
    flowing:
      'Will and feeling cooperate. What you want and what you need rarely fight, which gives a natural ease and self-acceptance.',
    tense:
      'Will and feeling pull in different directions. You may feel torn between what you want and what you need; working that tension out is a source of drive.',
  },
  'sun-mercury': {
    conjunction:
      'Mind and identity are fused: you think about who you are, and your ideas feel personal. You may identify strongly with your opinions.',
    flowing: 'Mind and identity cooperate: you express yourself clearly and confidently.',
    tense: 'Mind and identity are at odds: what you think and who you are can feel out of step.',
  },
  'sun-venus': {
    conjunction:
      'Charm and identity are fused: you value harmony, beauty and affection, and others tend to find you pleasant company.',
    flowing: 'Charm comes easily, and love and creativity support your sense of self.',
    tense: 'What you value and who you are can clash, until you learn to love on your own terms.',
  },
  'sun-mars': {
    conjunction:
      'Will and drive are fused: abundant energy, courage and competitiveness, sometimes impatience and a quick temper.',
    flowing: 'Energy and confidence work together: you act decisively and recover quickly.',
    tense:
      'Drive and identity collide: you may be combative or restless, and learn to direct strong energy wisely.',
  },
  'sun-jupiter': {
    conjunction:
      'Generosity and optimism are part of who you are; you think big and inspire others. Overconfidence is the risk.',
    flowing: 'Optimism and good faith support you; life tends to give you second chances.',
    tense: 'Big appetites and big promises: you may overreach, and learn the value of measure.',
  },
  'sun-saturn': {
    conjunction:
      'Seriousness and responsibility are part of who you are. Confidence may come late, but it is built to last.',
    flowing:
      'Discipline supports ambition: you are steady, reliable and able to work for the long term.',
    tense:
      'Self-doubt and high standards may weigh on you; overcoming them builds real authority and resilience.',
  },
  'sun-uranus': {
    conjunction:
      'You are an individualist through and through: original, independent, sometimes rebellious.',
    flowing: 'Originality comes easily: you embrace change and bring fresh ideas.',
    tense:
      'A need for freedom clashes with stability; you may break rules, and change course suddenly.',
  },
  'sun-neptune': {
    conjunction:
      'Imagination and sensitivity are part of who you are: artistic, compassionate, sometimes unclear about your direction.',
    flowing: 'Intuition and imagination support you; you may have artistic or spiritual gifts.',
    tense:
      'Ideals and reality can blur; you may need to guard against confusion or self-deception.',
  },
  'sun-pluto': {
    conjunction:
      'Intensity and willpower are part of who you are; your life may involve deep transformations.',
    flowing: 'Inner strength and resilience support you; you regenerate after setbacks.',
    tense: 'Power struggles, inner and outer, push you to transform; control is a lifelong lesson.',
  },
  'moon-mercury': {
    conjunction: 'Thought and feeling are fused: you think with your heart and speak your moods.',
    flowing: 'Head and heart cooperate: you express feelings well and understand others.',
    tense: 'Head and heart argue: you may overthink feelings, or feel your thoughts too strongly.',
  },
  'moon-venus': {
    conjunction: 'Affection and comfort are fused: gentle, loving, with a need for harmony.',
    flowing: 'Warmth and charm come easily; relationships tend to feel nourishing.',
    tense:
      'What comforts you and what you desire may differ; you learn to balance needs and wants in love.',
  },
  'moon-mars': {
    conjunction: 'Feelings are fiery and quick: passionate, protective, sometimes reactive.',
    flowing: 'Emotional courage: you act on feelings confidently and stand up for those you love.',
    tense: 'Feelings can flare into anger; learning to pause turns reactivity into strength.',
  },
  'moon-jupiter': {
    conjunction: 'Big-hearted and generous: emotional optimism and warmth.',
    flowing: 'Emotional generosity and resilience; you tend to feel supported.',
    tense: 'Emotional excess: you may overdo comfort, or promise more than you can give.',
  },
  'moon-saturn': {
    conjunction: 'Feelings are held in check; you may have learned self-reliance early.',
    flowing: 'Emotional steadiness and loyalty; you are dependable in hard times.',
    tense:
      'Feelings may feel restricted or lonely at times; you learn to give yourself the care you need.',
  },
  'moon-uranus': {
    conjunction: 'Emotional independence: you need space, and your moods can change suddenly.',
    flowing: 'You handle change well emotionally and enjoy unconventional ways of living.',
    tense:
      'Restlessness and a need for freedom unsettle your emotional life; you need room to breathe.',
  },
  'moon-neptune': {
    conjunction: 'Deeply sensitive, empathic and imaginative; you absorb the moods around you.',
    flowing: 'Intuition and compassion flow easily; you may have a gift for art or care.',
    tense: 'Emotional boundaries blur; you may idealise, or be easily overwhelmed.',
  },
  'moon-pluto': {
    conjunction:
      'Emotions run deep and intense; you feel everything strongly and transform through it.',
    flowing: 'Emotional depth and resilience; you can support others through crises.',
    tense: 'Emotional intensity and issues of control; deep feelings ask to be faced honestly.',
  },
  'mercury-venus': {
    conjunction:
      'A graceful, pleasant way with words; you may have a gift for language, music or diplomacy.',
    flowing: 'Charm in speech; you communicate tactfully and appreciatively.',
    tense: 'What you think and what you like may clash; you may soften the truth to please.',
  },
  'mercury-mars': {
    conjunction: 'A sharp, quick, combative mind; you think fast and speak your mind.',
    flowing: 'Mental energy and decisiveness; you argue well and act on ideas.',
    tense: 'Words can become weapons; you may be argumentative or hasty in speech.',
  },
  'mercury-jupiter': {
    conjunction: 'A broad, optimistic mind with a love of ideas and learning.',
    flowing: 'Good judgment and a gift for teaching or explaining.',
    tense: 'Big ideas that overlook details; you may promise or say too much.',
  },
  'mercury-saturn': {
    conjunction: 'A serious, methodical, careful mind.',
    flowing: 'Practical, disciplined thinking; you are good at planning and concentration.',
    tense:
      'Self-criticism or pessimism in thought; you may doubt your mind until experience proves it.',
  },
  'mercury-uranus': {
    conjunction: 'A brilliant, original, fast mind, prone to flashes of insight.',
    flowing: 'Inventive thinking; you grasp new ideas quickly.',
    tense: 'A restless, contrary mind; your ideas may run ahead of others.',
  },
  'mercury-neptune': {
    conjunction: 'An imaginative, poetic, intuitive mind.',
    flowing: 'Imagination and words cooperate; a gift for story, music or image.',
    tense: 'Thinking can be vague or confused; facts need checking.',
  },
  'mercury-pluto': {
    conjunction: 'A penetrating, investigative mind that seeks hidden truths.',
    flowing: 'Depth of thought and persuasive speech.',
    tense: 'Obsessive thinking or power struggles in words; your words carry weight.',
  },
  'venus-mars': {
    conjunction: 'Passion and affection are fused: a strong romantic and creative drive.',
    flowing: 'Desire and affection cooperate; you are warm and attractive.',
    tense: 'Desire and affection pull apart; love may feel stormy or competitive.',
  },
  'venus-jupiter': {
    conjunction: 'Generous, affectionate and sociable; a love of pleasure and beauty.',
    flowing: 'Warmth and good fortune in relationships.',
    tense: 'Overindulgence or extravagance in love and pleasure.',
  },
  'venus-saturn': {
    conjunction: 'Serious, loyal love; affection given carefully and for the long term.',
    flowing: 'Steady, faithful relationships and a mature sense of beauty.',
    tense: 'Love may feel restricted or lonely at times; worth is learned slowly.',
  },
  'venus-uranus': {
    conjunction: 'An unconventional heart: you need freedom and excitement in love.',
    flowing: 'Unusual tastes and exciting, friendly relationships.',
    tense: 'Love and freedom clash; relationships may start and end suddenly.',
  },
  'venus-neptune': {
    conjunction: 'Romantic idealism and artistic sensitivity.',
    flowing: 'A gift for art and compassionate love.',
    tense: 'Idealising love; you need to see partners clearly.',
  },
  'venus-pluto': {
    conjunction: 'Intense, all-consuming love and attraction.',
    flowing: 'Deep, transforming relationships.',
    tense: 'Jealousy or power in love; relationships transform you.',
  },
  'mars-jupiter': {
    conjunction: 'Enthusiastic energy and big ambitions.',
    flowing: 'Confident action and good timing.',
    tense: 'Overreaching or recklessness; you may take on too much.',
  },
  'mars-saturn': {
    conjunction: 'Disciplined, controlled energy; endurance and persistence.',
    flowing: 'Effective, steady effort; you achieve through hard work.',
    tense: 'Frustration and blocked energy; you learn patience and timing.',
  },
  'mars-uranus': {
    conjunction: 'Sudden, electric energy and a rebellious streak.',
    flowing: 'Inventive action; you are quick to seize new opportunities.',
    tense: 'Impulsive or erratic energy; you need outlets for restlessness.',
  },
  'mars-neptune': {
    conjunction: 'Energy driven by inspiration and ideals.',
    flowing: 'Inspired action for causes or art.',
    tense: 'Energy can drain away or be misdirected; clarity of aim helps.',
  },
  'mars-pluto': {
    conjunction: 'Immense willpower and intensity.',
    flowing: 'Endurance and the power to regenerate.',
    tense: 'Power struggles and intense drive; energy needs constructive channels.',
  },
  'jupiter-saturn': {
    conjunction: `${GEN}it balances growth and limits, vision and realism.`,
    flowing: `${GEN}it brings a practical optimism, growth that is built to last.`,
    tense: `${GEN}it brings tension between expansion and caution, risk and safety.`,
  },
  'jupiter-uranus': {
    conjunction: `${GEN}it brings sudden opportunities and a love of freedom.`,
    flowing: `${GEN}it brings openness to the new and lucky breaks.`,
    tense: `${GEN}it brings restless idealism and abrupt changes of direction.`,
  },
  'jupiter-neptune': {
    conjunction: `${GEN}it brings spiritual idealism and compassion.`,
    flowing: `${GEN}it brings faith, imagination and generosity.`,
    tense: `${GEN}it brings unrealistic hopes; discernment is the lesson.`,
  },
  'jupiter-pluto': {
    conjunction: `${GEN}it brings ambition for influence and transformation.`,
    flowing: `${GEN}it brings resourcefulness and powerful growth.`,
    tense: `${GEN}it brings struggles over power and excess.`,
  },
  'saturn-uranus': {
    conjunction: `${GEN}it marks a tension between old and new, structure and freedom.`,
    flowing: `${GEN}it brings an ability to reform without destroying.`,
    tense: `${GEN}it brings conflict between tradition and change.`,
  },
  'saturn-neptune': {
    conjunction: `${GEN}it marks the work of giving form to ideals.`,
    flowing: `${GEN}it brings practical idealism.`,
    tense: `${GEN}it brings tension between dreams and reality.`,
  },
  'saturn-pluto': {
    conjunction: `${GEN}it marks endurance through hard collective times.`,
    flowing: `${GEN}it brings resilience and strategic strength.`,
    tense: `${GEN}it brings pressure and confrontation with authority.`,
  },
  'uranus-neptune': {
    conjunction: `${GEN}it marks a generation of new ideals and spiritual change.`,
    flowing: `${GEN}it brings intuitive innovation.`,
    tense: `${GEN}it brings tension between vision and upheaval.`,
  },
  'uranus-pluto': {
    conjunction: `${GEN}it marks a generation of radical change.`,
    flowing: `${GEN}it brings capacity for transformation.`,
    tense: `${GEN}it brings upheaval and revolutionary pressure.`,
  },
  'neptune-pluto': {
    conjunction: `${GEN}it marks a deep, centuries-long cycle of change.`,
    flowing:
      'A sextile almost everyone born since the 1940s shares: a slow background of spiritual and collective change, more a mark of the era than of a person.',
    tense: `${GEN}it brings a collective tension between ideals and power.`,
  },
};
