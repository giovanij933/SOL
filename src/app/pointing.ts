/**
 * Point the phone at the sky: the sky view follows the phone's motion sensors.
 *
 * Sensors. Where `deviceorientationabsolute` exists (Chrome on Android) its α counts from
 * magnetic north. iOS Safari's `deviceorientation` counts α from wherever the phone faced
 * when it started, and gives the compass heading apart (`webkitCompassHeading`): the offset
 * between them, smoothed, makes α absolute (core/orientation/device.ts). Elsewhere α is
 * relative: the view starts facing where it did and the note says to line it up by dragging
 * sideways. iOS asks for permission first (`DeviceOrientationEvent.requestPermission`, from
 * the button's press); refused, the note says so.
 *
 * North. Compasses find magnetic north; the World Magnetic Model gives the declination at
 * the observer's place today (core/geomag/wmm.ts), which turns it into true north. The real
 * date is used, not the simulated one: the phone's compass works now.
 *
 * The orientation is handed to the sky view (`SkyView.point`), which smooths it. Pointing
 * stops on leaving the sky view, on applying a link, or from the button.
 */

import { decimalYear, magneticField } from '@/core/geomag/wmm';
import {
  deviceView,
  iosAlphaOffset,
  smoothAngle,
  trueAlpha,
  wrap360,
} from '@/core/orientation/device';
import type { SkyView } from '@/sim/sky';
import type { AppStore, PointingNorth } from '@/sim/store';

/** No reading within this long (ms) means the device has no motion sensors. */
const NO_SENSOR_MS = 2500;
/** Weight of each new compass reading in the iOS offset (its readings jitter by degrees). */
const COMPASS_SMOOTHING = 0.1;

interface OrientationEventLike {
  readonly alpha: number | null;
  readonly beta: number | null;
  readonly gamma: number | null;
  readonly absolute?: boolean;
  readonly webkitCompassHeading?: number;
  readonly webkitCompassAccuracy?: number;
}

interface PermissionCapable {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/** The phone can report its orientation (and has a touch screen: a desktop's never fires). */
export function canPoint(): boolean {
  return (
    typeof window !== 'undefined' &&
    'DeviceOrientationEvent' in window &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

export class Pointing {
  private listening: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private iosOffset: number | null = null;
  private declination = 0;
  /** α relative (no compass): the offset already set to keep the view's heading. */
  private relativeStarted = false;

  constructor(
    private readonly store: AppStore,
    private readonly sky: SkyView,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Start following the phone. Call from a user's press (iOS asks for permission then). */
  async start(): Promise<void> {
    if (this.listening) return;
    const ctor = (globalThis as { DeviceOrientationEvent?: PermissionCapable })
      .DeviceOrientationEvent;
    if (!ctor) {
      this.set('off', 'none', 'This device does not report which way it faces.');
      return;
    }
    this.set('waiting', 'none', null);
    if (typeof ctor.requestPermission === 'function') {
      let answer: string;
      try {
        answer = await ctor.requestPermission();
      } catch {
        answer = 'denied';
      }
      if (answer !== 'granted') {
        this.set(
          'off',
          'none',
          'Motion and orientation access was refused. Allow it in the browser’s settings for this site, then try again.',
        );
        return;
      }
    }
    const place = this.store.getState().place;
    const field = magneticField(place.latDeg, place.lonDeg, 0, decimalYear(this.now()));
    this.declination = field.declDeg;
    this.iosOffset = null;
    this.relativeStarted = false;
    this.sky.headingOffset = 0;
    this.listening =
      'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(this.listening, this.listener);
    this.timer = setTimeout(() => {
      if (this.store.getState().pointing.status === 'waiting') {
        this.stop();
        this.set('off', 'none', 'This device does not report which way it faces.');
      }
    }, NO_SENSOR_MS);
  }

  /** Stop following the phone; the view turns level where it faces. */
  stop(): void {
    if (this.listening) window.removeEventListener(this.listening, this.listener);
    this.listening = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sky.stopPointing();
    const p = this.store.getState().pointing;
    if (p.status !== 'off') this.set('off', p.north, null);
  }

  get active(): boolean {
    return this.listening !== null;
  }

  private readonly listener = (e: Event): void =>
    this.onEvent(e as unknown as OrientationEventLike);

  private onEvent(e: OrientationEventLike): void {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    let alpha = e.alpha;
    let north: PointingNorth;
    if (typeof e.webkitCompassHeading === 'number' && !(e.webkitCompassAccuracy! < 0)) {
      // iOS: α from an arbitrary start; the compass heading fixes it.
      const target = iosAlphaOffset(e.alpha, e.webkitCompassHeading);
      this.iosOffset =
        this.iosOffset === null ? target : smoothAngle(this.iosOffset, target, COMPASS_SMOOTHING);
      alpha = trueAlpha(wrap360(e.alpha + this.iosOffset), this.declination);
      north = 'true';
    } else if (this.listening === 'deviceorientationabsolute' || e.absolute === true) {
      alpha = trueAlpha(e.alpha, this.declination);
      north = 'true';
    } else {
      north = 'none';
    }
    const view = deviceView({ alphaDeg: alpha, betaDeg: e.beta, gammaDeg: e.gamma }, screenAngle());
    if (north === 'none' && !this.relativeStarted) {
      // Keep the view's heading: the phone's first direction is where the view faced.
      const look = this.sky.getLook();
      const az = Math.atan2(view.forward[0], view.forward[1]);
      this.sky.headingOffset = (look.azDeg * Math.PI) / 180 - az;
      this.relativeStarted = true;
    }
    this.sky.point(view.forward, view.up);
    const p = this.store.getState().pointing;
    if (p.status !== 'on' || p.north !== north) {
      this.set(
        'on',
        north,
        north === 'none'
          ? 'No compass reading: the view starts where it was. Drag sideways to line it up with the sky.'
          : null,
      );
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private set(status: 'off' | 'waiting' | 'on', north: PointingNorth, note: string | null): void {
    this.store.setState({
      pointing: { status, north, note, declinationDeg: this.declination },
    });
  }
}

/** The screen's rotation from the device's natural orientation (degrees). */
function screenAngle(): number {
  const a = screen.orientation?.angle;
  if (typeof a === 'number') return a;
  const legacy = (window as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}
