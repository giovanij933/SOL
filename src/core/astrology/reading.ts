/**
 * A natal reading (pure): the astrological tradition's interpretation of a chart, put
 * together from a library of short texts (`ReadingText`: a sign for each planet, a house
 * for each planet, the angles, the aspects, the balance of elements and modalities).
 *
 * The texts are the tradition's meanings, written for this app; they carry no claim that
 * the sky shapes a person. Controlled tests of astrologers and of readings (Carlson 1985,
 * Nature 318:419) found no match better than chance; a reading feels apt mostly because it
 * describes what is true of most people (the Barnum or Forer effect). The reading says so.
 *
 * The composer is deterministic: the same chart gives the same reading. It reads only
 * signs, houses, aspects and retrograde motion, the way a written natal report does, and
 * makes no forecasts.
 */

import { ASPECTS, findAspects, type AspectId } from './aspects';
import { signOf, SIGNS } from './zodiac';

/** The points a reading interprets, in the order it takes them. */
export const READING_PLANETS = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
] as const;
export type ReadingPlanet = (typeof READING_PLANETS)[number];
export type ReadingPointId = ReadingPlanet | 'node';

export const PLANET_NAMES: Record<ReadingPointId, string> = {
  sun: 'Sun',
  moon: 'Moon',
  mercury: 'Mercury',
  venus: 'Venus',
  mars: 'Mars',
  jupiter: 'Jupiter',
  saturn: 'Saturn',
  uranus: 'Uranus',
  neptune: 'Neptune',
  pluto: 'Pluto',
  node: 'North Node',
};

export type Element = 'fire' | 'earth' | 'air' | 'water';
export type Modality = 'cardinal' | 'fixed' | 'mutable';
export const ELEMENTS: readonly Element[] = ['fire', 'earth', 'air', 'water'];
export const MODALITIES: readonly Modality[] = ['cardinal', 'fixed', 'mutable'];

/** A sign's element and modality (0 = Aries). */
export function elementOf(sign: number): Element {
  return ELEMENTS[sign % 4]!;
}
export function modalityOf(sign: number): Modality {
  return MODALITIES[sign % 3]!;
}

/** Each sign's ruler, with the modern rulers of Scorpio, Aquarius and Pisces. */
export const SIGN_RULERS: readonly ReadingPlanet[] = [
  'mars',
  'venus',
  'mercury',
  'moon',
  'sun',
  'mercury',
  'venus',
  'pluto',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
];

/** The aspects' three families, which the texts are written for. */
export type AspectFamily = 'conjunction' | 'flowing' | 'tense';
export function aspectFamily(kind: AspectId): AspectFamily {
  if (kind === 'conjunction') return 'conjunction';
  return kind === 'trine' || kind === 'sextile' ? 'flowing' : 'tense';
}

/** Key for a pair of planets, in READING_PLANETS order: "sun-moon", "venus-mars". */
export function pairKey(a: ReadingPlanet, b: ReadingPlanet): string {
  const [x, y] = READING_PLANETS.indexOf(a) < READING_PLANETS.indexOf(b) ? [a, b] : [b, a];
  return `${x}-${y}`;
}

/** Every pair of the ten planets: 45 keys. */
export function allPairKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < READING_PLANETS.length; i++)
    for (let j = i + 1; j < READING_PLANETS.length; j++)
      out.push(`${READING_PLANETS[i]}-${READING_PLANETS[j]}`);
  return out;
}

/** The library a reading is assembled from. Every list of twelve runs Aries … Pisces or 1st … 12th. */
export interface ReadingText {
  readonly signs: readonly { readonly keywords: string; readonly style: string }[];
  /** What each point stands for, opening its section. */
  readonly points: Record<ReadingPointId, { readonly title: string; readonly theme: string }>;
  readonly inSign: Record<ReadingPointId, readonly string[]>;
  readonly inHouse: Record<ReadingPointId, readonly string[]>;
  readonly houses: readonly string[];
  readonly ascendant: readonly string[];
  readonly midheaven: readonly string[];
  readonly retrograde: Partial<Record<ReadingPlanet, string>>;
  /** Per pair (pairKey), a text for each family of aspect. */
  readonly aspects: Record<string, Record<AspectFamily, string>>;
  readonly aspectKinds: Record<AspectId, string>;
  readonly elements: Record<Element, { readonly strong: string; readonly weak: string }>;
  readonly modalities: Record<Modality, { readonly strong: string; readonly weak: string }>;
  /** Several planets in one sign or house. */
  readonly stellium: string;
  readonly generational: string;
  readonly about: readonly string[];
}

export interface ReadingPoint {
  readonly id: ReadingPointId;
  /** Longitude in the chart's zodiac, radians. */
  readonly lon: number;
  readonly retrograde: boolean;
  /** 1–12, or null without a birth time (or where the house system has no answer). */
  readonly house: number | null;
}

export interface ReadingInput {
  readonly points: readonly ReadingPoint[];
  /** Radians, or null without a birth time. */
  readonly ascendant: number | null;
  readonly midheaven: number | null;
  /** Planets whose sign changes during the birth day, when the time is unknown. */
  readonly signChanges?: readonly {
    readonly id: ReadingPointId;
    readonly from: number;
    readonly to: number;
  }[];
}

export interface ReadingParagraph {
  /** A short label: "Sun in Leo", "Moon square Saturn · 1°12′". */
  readonly label?: string;
  readonly text: string;
}

export interface ReadingSection {
  readonly id: string;
  readonly title: string;
  readonly intro?: string;
  readonly paragraphs: readonly ReadingParagraph[];
}

export interface Reading {
  readonly sections: readonly ReadingSection[];
  /** "Sun in Leo · Moon in Pisces · Virgo rising". */
  readonly summary: string;
}

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];

/** How many aspects the reading describes, the tightest first. */
export const READING_ASPECT_LIMIT = 12;

function signName(lon: number): string {
  return SIGNS[signOf(lon).sign]!.name;
}

function orbLabel(deg: number): string {
  const d = Math.floor(deg);
  const m = Math.floor((deg - d) * 60);
  return `${d}°${String(m).padStart(2, '0')}′`;
}

function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Element and modality counts over the ten planets, the ascendant counted too when known. */
export function balance(input: ReadingInput): {
  elements: Record<Element, number>;
  modalities: Record<Modality, number>;
} {
  const elements: Record<Element, number> = { fire: 0, earth: 0, air: 0, water: 0 };
  const modalities: Record<Modality, number> = { cardinal: 0, fixed: 0, mutable: 0 };
  const signs = input.points.filter((p) => p.id !== 'node').map((p) => signOf(p.lon).sign);
  if (input.ascendant !== null) signs.push(signOf(input.ascendant).sign);
  for (const s of signs) {
    elements[elementOf(s)] += 1;
    modalities[modalityOf(s)] += 1;
  }
  return { elements, modalities };
}

/** Compose the reading. Throws if the library lacks a text the chart needs. */
export function composeReading(input: ReadingInput, text: ReadingText): Reading {
  const byId = new Map(input.points.map((p) => [p.id, p]));
  const timeKnown = input.ascendant !== null;
  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new Error(`The reading's library has no text for ${what}`);
    return v;
  };
  const sections: ReadingSection[] = [];

  // --- Overview: the big three, the chart's ruler, the balance, the clusters.
  const sun = byId.get('sun');
  const moon = byId.get('moon');
  const big: string[] = [];
  if (sun) big.push(`Sun in ${signName(sun.lon)}`);
  if (moon) big.push(`Moon in ${signName(moon.lon)}`);
  if (input.ascendant !== null) big.push(`${signName(input.ascendant)} rising`);
  const overview: ReadingParagraph[] = [];
  if (sun && moon) {
    const s = signOf(sun.lon).sign;
    const m = signOf(moon.lon).sign;
    let t =
      `The Sun in ${SIGNS[s]!.name} (${text.signs[s]!.keywords}) is the self you grow into; ` +
      `the Moon in ${SIGNS[m]!.name} (${text.signs[m]!.keywords}) is what you need to feel at home.`;
    if (input.ascendant !== null) {
      const a = signOf(input.ascendant).sign;
      t += ` ${SIGNS[a]!.name} rising (${text.signs[a]!.keywords}) is the manner others meet first.`;
    }
    overview.push({ label: 'The big three', text: t });
  }
  if (input.ascendant !== null) {
    const ruler = SIGN_RULERS[signOf(input.ascendant).sign]!;
    const rp = byId.get(ruler);
    if (rp) {
      const where = rp.house !== null ? `, in the ${ORD[rp.house - 1]!} house` : '';
      overview.push({
        label: `Chart ruler: ${PLANET_NAMES[ruler]}`,
        text:
          `${PLANET_NAMES[ruler]} rules your rising sign, which makes it the chart's ruler: ` +
          `its story colours the whole chart. It stands in ${signName(rp.lon)}${where}. ` +
          `${text.points[ruler].theme}`,
      });
    }
  }
  const bal = balance(input);
  const total = ELEMENTS.reduce((n, e) => n + bal.elements[e], 0);
  for (const e of ELEMENTS) {
    const n = bal.elements[e];
    if (n >= Math.ceil(total * 0.4))
      overview.push({ label: `Much ${e} (${n} of ${total})`, text: text.elements[e].strong });
    else if (n <= 1)
      overview.push({
        label: n === 0 ? `No ${e}` : `Little ${e} (1 of ${total})`,
        text: text.elements[e].weak,
      });
  }
  for (const m of MODALITIES) {
    const n = bal.modalities[m];
    if (n >= Math.ceil(total * 0.5))
      overview.push({ label: `Mostly ${m} (${n} of ${total})`, text: text.modalities[m].strong });
    else if (n <= 1)
      overview.push({
        label: n === 0 ? `Nothing ${m}` : `Little ${m} (1 of ${total})`,
        text: text.modalities[m].weak,
      });
  }
  // A stellium: four or more planets in one sign, or (with a birth time) one house.
  const planets = READING_PLANETS.map((id) => byId.get(id)).filter((p) => p !== undefined);
  const bySign = new Map<number, string[]>();
  const byHouse = new Map<number, string[]>();
  for (const p of planets) {
    const s = signOf(p.lon).sign;
    bySign.set(s, [...(bySign.get(s) ?? []), PLANET_NAMES[p.id]]);
    if (p.house !== null)
      byHouse.set(p.house, [...(byHouse.get(p.house) ?? []), PLANET_NAMES[p.id]]);
  }
  for (const [s, names] of bySign)
    if (names.length >= 4)
      overview.push({
        label: `Stellium in ${SIGNS[s]!.name}`,
        text: `${listText(names)} all stand in ${SIGNS[s]!.name}. ${text.stellium} Here that means ${text.signs[s]!.style}`,
      });
  for (const [h, names] of byHouse)
    if (names.length >= 4)
      overview.push({
        label: `Stellium in the ${ORD[h - 1]!} house`,
        text: `${listText(names)} all stand in the ${ORD[h - 1]!} house, ${text.houses[h - 1]}. ${text.stellium}`,
      });
  sections.push({
    id: 'overview',
    title: 'Overview',
    paragraphs: overview,
  });

  // --- One section per personal planet, then the angles, then the generation.
  const pointSection = (
    id: ReadingPointId,
    extra: ReadingParagraph[] = [],
  ): ReadingSection | null => {
    const p = byId.get(id);
    if (!p) return null;
    const s = signOf(p.lon).sign;
    const paragraphs: ReadingParagraph[] = [
      {
        label: `${PLANET_NAMES[id]} in ${SIGNS[s]!.name}`,
        text: need(text.inSign[id]?.[s], `${id} in sign ${s}`),
      },
    ];
    const change = input.signChanges?.find((c) => c.id === id);
    if (change)
      paragraphs.push({
        label: `Or ${PLANET_NAMES[id]} in ${SIGNS[change.to]!.name}`,
        text:
          `${PLANET_NAMES[id]} moved from ${SIGNS[change.from]!.name} into ${SIGNS[change.to]!.name} ` +
          `during the day of birth; without the time, either may be yours. ` +
          need(text.inSign[id]?.[change.to], `${id} in sign ${change.to}`),
      });
    if (p.house !== null)
      paragraphs.push({
        label: `${PLANET_NAMES[id]} in the ${ORD[p.house - 1]!} house`,
        text: need(text.inHouse[id]?.[p.house - 1], `${id} in house ${p.house}`),
      });
    const retro = id !== 'node' && id !== 'sun' && id !== 'moon' ? text.retrograde[id] : undefined;
    if (p.retrograde && retro)
      paragraphs.push({ label: `${PLANET_NAMES[id]} retrograde`, text: retro });
    paragraphs.push(...extra);
    return { id, title: text.points[id].title, intro: text.points[id].theme, paragraphs };
  };
  const push = (s: ReadingSection | null) => {
    if (s) sections.push(s);
  };

  push(pointSection('sun'));
  push(pointSection('moon'));
  if (input.ascendant !== null) {
    const a = signOf(input.ascendant).sign;
    sections.push({
      id: 'ascendant',
      title: 'The Ascendant: how you meet the world',
      intro:
        'The sign rising on the eastern horizon at birth: the first impression, the body’s ' +
        'manner, the way into the chart. It changes every two hours or so, so it needs the time.',
      paragraphs: [
        { label: `${SIGNS[a]!.name} rising`, text: need(text.ascendant[a], `ascendant ${a}`) },
      ],
    });
  }
  for (const id of ['mercury', 'venus', 'mars', 'jupiter', 'saturn'] as const)
    push(pointSection(id));

  const outer: ReadingParagraph[] = [];
  for (const id of ['uranus', 'neptune', 'pluto'] as const) {
    const s = pointSection(id);
    if (s) outer.push({ label: s.title, text: s.intro ?? '' }, ...s.paragraphs);
  }
  if (outer.length)
    sections.push({
      id: 'generation',
      title: 'Uranus, Neptune and Pluto: the generation',
      intro: text.generational,
      paragraphs: outer,
    });

  const direction: ReadingParagraph[] = [];
  if (input.midheaven !== null) {
    const m = signOf(input.midheaven).sign;
    direction.push({
      label: `Midheaven in ${SIGNS[m]!.name}`,
      text: need(text.midheaven[m], `midheaven ${m}`),
    });
  }
  const node = pointSection('node');
  if (node) direction.push({ text: node.intro ?? '' }, ...node.paragraphs);
  if (direction.length)
    sections.push({
      id: 'direction',
      title: timeKnown
        ? 'Vocation and direction: the Midheaven and the Node'
        : 'Direction: the North Node',
      paragraphs: direction,
    });

  // --- Aspects between the ten planets, the tightest first.
  const ids = planets.map((p) => p.id as ReadingPlanet);
  const aspects = findAspects(planets.map((p) => p.lon)).slice(0, READING_ASPECT_LIMIT);
  if (aspects.length) {
    const kindsSeen = new Set<AspectId>();
    const paragraphs: ReadingParagraph[] = aspects.map((a) => {
      const pa = ids[a.a]!;
      const pb = ids[a.b]!;
      const asp = ASPECTS.find((x) => x.id === a.kind)!;
      kindsSeen.add(a.kind);
      const unsure =
        !timeKnown && (pa === 'moon' || pb === 'moon')
          ? ' (Without the birth time the Moon’s place is uncertain by up to 7°, so this aspect may not hold.)'
          : '';
      return {
        label: `${PLANET_NAMES[pa]} ${asp.name.toLowerCase()} ${PLANET_NAMES[pb]} · ${orbLabel(a.orbDeg)}`,
        text: need(text.aspects[pairKey(pa, pb)]?.[aspectFamily(a.kind)], `${pa}-${pb}`) + unsure,
      };
    });
    sections.push({
      id: 'aspects',
      title: 'Aspects: how the parts talk to each other',
      intro:
        'Planets at certain angles along the zodiac are said to work together. ' +
        ASPECTS.filter((x) => kindsSeen.has(x.id))
          .map((x) => text.aspectKinds[x.id])
          .join(' '),
      paragraphs,
    });
  }

  sections.push({
    id: 'about',
    title: 'About this reading',
    paragraphs: text.about.map((t) => ({ text: t })),
  });

  return { sections, summary: big.join(' · ') };
}

/** The labels of houses for display ("the 7th house"). */
export function houseOrdinal(house: number): string {
  return ORD[house - 1]! ?? String(house);
}
