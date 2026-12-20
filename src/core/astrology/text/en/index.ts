/**
 * The reading's English library (see core.ts). Imported lazily by the interface: about
 * 60 kB of text that no other part of the app needs.
 */

import type { ReadingText } from '../../reading';
import { ASPECT_TEXT } from './aspects';
import {
  ABOUT_TEXT,
  ASCENDANT_TEXT,
  ASPECT_KIND_TEXT,
  ELEMENT_TEXT,
  GENERATIONAL_TEXT,
  HOUSE_TEXT,
  MIDHEAVEN_TEXT,
  MODALITY_TEXT,
  POINT_TEXT,
  RETROGRADE_TEXT,
  SIGN_TEXT,
  STELLIUM_TEXT,
} from './core';
import { IN_HOUSE_TEXT } from './inHouse';
import { IN_SIGN_TEXT } from './inSign';

export const READING_TEXT_EN: ReadingText = {
  signs: SIGN_TEXT,
  points: POINT_TEXT,
  inSign: IN_SIGN_TEXT,
  inHouse: IN_HOUSE_TEXT,
  houses: HOUSE_TEXT,
  ascendant: ASCENDANT_TEXT,
  midheaven: MIDHEAVEN_TEXT,
  retrograde: RETROGRADE_TEXT,
  aspects: ASPECT_TEXT,
  aspectKinds: ASPECT_KIND_TEXT,
  elements: ELEMENT_TEXT,
  modalities: MODALITY_TEXT,
  stellium: STELLIUM_TEXT,
  generational: GENERATIONAL_TEXT,
  about: ABOUT_TEXT,
};
