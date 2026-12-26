# Changelog

All notable changes, newest first. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added — Mars's moons, Triton and Charon at JPL's precision

- Phobos, Deimos, Triton and Charon now come from JPL's current satellite ephemerides
  (mar099, nep098, plu060), fitted to within 1 km like the other moons, 1890–2101. They
  were 17 km (Mars's moons), 950 km (Triton) and 590 km (Charon) off. Mars's two moons
  need half as much data as the nineteen others together (Phobos circles Mars in under
  eight hours), so theirs is fetched only while Mars, Phobos or Deimos is in focus.
- Pluto's centre is within 0.4 km of JPL's, from 11.7 km: Charon's mass is now plu060's.
- Where the data is not held, Charon follows Pluto's rotation model with its phase
  calibrated against plu060, as Triton's is: 150 km off at worst, from 590.

### Changed — the belts from the Minor Planet Center

- The asteroid and Kuiper belts now come from the Minor Planet Center's orbit database,
  MPCORB, at its standard epoch of 2026-06-09, in place of Lowell Observatory's astorb
  snapshot of 2013. Still the brightest 150,000 well-determined orbits, now of 1.6 million
  known: 4,038 trans-Neptunian objects where there were 940, and 14,700 Jupiter Trojans.
  Near the present the dots are much closer to where the bodies are: Ceres, Pallas, Juno and
  Vesta within 0.01° of JPL a year either side of the epoch, where the old elements were up
  to 1.2° off. The tiers are rebuilt when the MPC moves its epoch, about twice a year.
- MPCORB's header ships beside the belts, as the MPC asks, and the help panel credits it.

### Added — the copper Moon

- In a total lunar eclipse the Moon is copper, not black: sunlight bent into Earth's
  shadow by its air, reddened on the way and with a bluish rim from ozone at the shadow's
  edge. Rays grazing Earth are traced through the US Standard Atmosphere 1976 with
  Edlén's refractivity and the sky's own optical depths, and the light reaching each depth
  in the shadow is integrated over the Sun's limb-darkened disk. At mid-eclipse the Moon is
  some 10 magnitudes below the full Moon (9 to 11.5 over NASA's 166 totals of 1901–2100),
  darker and redder the deeper the eclipse. Earth now casts its shadow with 80 km of air,
  which puts the umbra's visible edge 1/57 of its radius outside the plain one (eclipse
  timings: 1/85 to 1/50). Volcanic aerosol is not modelled, and the clouds along the limb
  are an estimate (ADR-0020).
- A curated moment: the total lunar eclipse of 7 September 2025.
- The info panel's magnitude from Earth counts eclipses, as the bodies' points already
  did: the Moon at mid-eclipse on 7 September 2025 reads −2.7, not the full Moon's −12.8.

### Added — asteroids and comets at JPL's precision

- The fifteen asteroids, dwarf planets and comets now come from JPL Horizons, each body's
  own orbit solution integrated with the planets (and a comet's outgassing), fitted to
  within 1 km and fetched a decade at a time; the present decade's comes with the install.
  The two-body orbits they replace were off by up to 0.8 AU for the large asteroids, 3.7 AU
  for Halley and 41 AU for Borisov far from their epochs, now measured in the accuracy
  tests. The information panel says "JPL Horizons (orbit solution integrated)", and their
  orbit lines are the osculating orbits through JPL's places. The monthly data refresh
  asks Horizons again.
- 3I/ATLAS's elements are JPL's (SBDB solution 55), no longer provisional.
- 3I/ATLAS has a coma and tails, from the Minor Planet Center's magnitude law
  (provisional). It was a point before, for want of a law. JPL's own automatic fit reads
  1.6 to 5.3 magnitudes fainter than the total magnitudes reported to the MPC, so the MPC's
  is used (ADR-0013).

### Added — the moons at JPL's precision

- Jupiter's four large moons, Saturn's eight and Uranus's five now come from JPL's own
  ephemerides (jup365, sat441, ura111), fitted to within 1 km, fetched a decade at a time
  with the planets. The theories they replace were off by 290 to 3,800 km (Hyperion by
  12,000 km), now measured in the accuracy tests. The information panel says
  "JPL satellite ephemerides". Offline, a decade not yet visited uses the theories.

### Added — point the phone at the sky

- **Point** (sky view, on a phone or tablet): hold the phone up and the view shows the
  part of the sky it faces, tilting as the phone does. North is true north: the compass's
  magnetic north is corrected by the World Magnetic Model 2025's declination at your place
  (up to about 20° where people live). On iPhone the browser asks for motion access first.
- **Align**: with the Moon or a bright planet in the middle of the view, one tap lines the
  compass up on it. A sideways drag also turns the heading.
- Without a compass reading, the view keeps its heading and says to line it up by
  dragging; a refused permission and a device without sensors each say so.

### Fixed

- A sunlit Earth seen small against deep space, at the dark sky's exposure, drew as a
  black disk with a few bright pixels round its edge. Its surface, air, clouds and glint,
  each at the brightest value the frame holds, added up past it to infinity, which the tone
  mapping turned into black. What the frame holds is now clamped before it is tone-mapped
  and metered: such a disk is white, as an overexposed photograph shows it.

### Added — birth chart readings

- **A reading for a birth** (Chart tab → Birth chart reading…): enter the date, the time
  (or "time unknown") and the city of birth, and read the astrological tradition's
  interpretation of that chart: the Sun, Moon and rising sign, the chart's ruler, the
  balance of elements and modalities, each planet by sign and house, the outer planets as a
  generation, the Midheaven and the North Node, and the tightest aspects. Assembled from
  about 470 short texts written for the app; labelled as a cultural tradition, not a
  science, and making no forecasts (ADR-0016).
- The birth time is read in the birthplace's own time zone, as its clocks then ran: a
  time the clocks skipped is refused, one they repeated can be either, and a UTC offset can
  be given instead. Without a time, the reading leaves out the rising sign and houses and
  says if the Moon changed sign that day.
- Birth details are never stored or put in the address bar. "Show this sky" takes the app
  to that moment and place.

### Added — astrology, as coordinates

- **The zodiac in the sky view** (Y, or the toolbar's Zodiac): the ecliptic, the band 8°
  either side of it and the twelve tropical signs' bounds and names, beside the
  constellation figures. It shows how far the signs have slipped from the stars they are
  named after (about 24°), and the Sun crossing Ophiuchus, which has no sign.
- **The Chart tab** (A): an astrological chart for the moment and place on screen: each
  body's sign and degree (retrograde marked), its house, and the constellation it actually
  stands in; the ascendant and midheaven; Placidus, whole-sign or equal houses; aspects
  with their orbs; tropical or sidereal (Lahiri) zodiac. Positions are apparent places
  from DE440, within 0.35″ of an independent reduction; the angles and houses agree with
  independent solvers to 0.0002″. A link opens it: `chart=sidereal,whole-sign`.
- Presented as a convention, not a forecast: the app gives no interpretations (ADR-0015).

### Added — the night sky's missing light

- **Zodiacal light**: sunlight scattered by the interplanetary dust, by angle from the Sun
  and from the ecliptic, from Leinert et al. (1998)'s table, reddened as they measure it.
  Drawn near Earth's orbit, where the table holds (fading out between 0.05 and 0.15 au
  from 1 au, and 0.02 and 0.06 au from the ecliptic plane); in the sky view it shows
  through the air and is dimmed by it, as the stars are.
- **The Milky Way**: the light of the stars too faint to draw one by one, as an all-sky
  map (139 kB) calibrated to Pioneer 10's measurements from beyond the zodiacal light
  (Leinert's Table 35): each of its 870 cells within 0.11 % of Pioneer's, with the stars
  the app draws taken out so none is counted twice. Its structure comes from AT-HYG (Tycho-2,
  Hipparcos and Gliese with Gaia DR3, to V ≈ 11), its colour from the same stars. The
  Magellanic Clouds come from HyperLeda's photometry.
- **Earthshine**: the Moon's night side is lit by Earth, as bright as Earth's phase makes
  it (Mallama & Hilton 2018's phase law, built on earthshine measurements). Other moons
  are lit by their planets the same way. Earth's magnitude in the information panel now
  follows the same law.
- The exposure decides where any of it shows: the Milky Way from a dark site on a moonless
  night, not beside a bright crescent (the eye adapts across the field and sees the
  earthshine there; the camera's single exposure does not).

### Added — M5 Precision tier

- **JPL's own positions.** From 1890 to 2101 the Sun, Mercury, Venus, Earth, the Moon and
  the Mars to Pluto systems are placed by JPL's DE440, the ephemeris spacecraft are
  navigated with: its records, evaluated in the browser, agree with jplephem reading the
  same file to 1.2 mm, and with JPL Horizons to 3.5 m for the Moon. The app fetches the
  records for the decade on screen as the clock reaches it (0.7 MB, once; the present
  decade is kept for offline use at install). Until they arrive, outside those years, and
  offline in a decade not seen before, astronomy-engine stands in (seen from Earth, up to
  21.5″ off, for Saturn; in June 1997, 10 km for the Moon and 6″ for Jupiter); the
  information panel names the source and its tier.
- **The data refreshes itself.** On the 3rd of each month a workflow fetches every raw
  input again from its primary source (IERS's Earth orientation and leap seconds, JPL,
  the minor planets' elements), rebuilds what derives from it and, when anything changed,
  runs the checks and opens a pull request with the diff.

### Fixed — found building the precision tier

- **A rebuild of the data on another day rewrote every generated file**, though only
  their dates had changed. A rebuilt file now keeps its date unless its content changed,
  so a refresh with nothing new changes nothing.

### Added — M4 Ship quality

- **Install it; it works offline.** A web manifest with icons (any and maskable) and a
  service worker: after the first visit the code, the data (the city list and the belts
  included), the fonts and every body's first map are kept, about 10 MB, and larger maps
  as they are first seen. A link opens offline too. A new version installs in the
  background (an open app looks hourly); a line above the time controls offers to reload
  into it, back to the same view.
- **Fewer pixels when frames are slow.** The resolution follows the frame rate: it steps
  down below 25 frames a second (to half the pixels each way at most) and back up above
  fifty. `res=0.5` in the address fixes it; the share drawn shows beside the renderer.
- **A layout for phones.** Held upright, a phone's toolbar keeps search, views and the
  camera modes, in two rows beside the clock instead of four; the scale, the layers, the
  units, info and help are behind More. Escape or a tap elsewhere closes it. On the
  narrowest phones the time controls show a calendar in place of the date, which the
  clock shows above.
- **Accessible.** An automated check (axe, WCAG 2.2 A and AA) finds nothing on a wide
  screen, in the sky view or on a phone, and every line of text keeps a contrast of 4.5:1
  over the brightest scenes (the Moon filling the view, Earth's limb behind the clock).
  - Keyboard: search, help, views and the place keep the focus inside while open, and
    give it back to what opened them when closed.
  - Screen readers: a sentence describes the scene (the body, what the camera does,
    whether it is true to scale; in the sky view, the place). The page is divided into
    landmarks: the clock, the toolbar, the view, the panel and the time controls. The
    search button announces its shortcuts.
  - Motion: turning on the system's "reduce motion" applies at once, without a reload.
    Flights become cuts, and the camera stops when let go.
  - Touch: on a touch screen the help lists the gestures first.

### Fixed — found in the accessibility review

- **In Chrome and Firefox the panels had lost their blur and most of their shade.** The
  build kept only Safari's prefixed form of the rule. Over a bright Moon, the text on the
  panels was harder to read than intended.
- **Dim text fell below a readable contrast.** The faintest grey was too dark even on the
  panels' own colour (4.48:1, where 4.5:1 is the least WCAG AA allows). Over a bright limb
  the clock's and the readout's secondary lines, the place button and the renderer's badge
  fell below it too.

### Fixed — found laying it out for phones

- **On most Android phones (360 px wide) the time controls ran past the screen's edge** and
  cut "Now" off; at 320 px (a phone set to a large display size), by 54 px.
- **On phones the toolbar's icon buttons had lost their names for screen readers**: the
  rule that hid their labels from sight hid them from everything.
- **A press between the toolbar's buttons did not reach the scene**: where the toolbar
  wraps, a drag that started beside a short row did nothing.

### Fixed — found making it work offline

- **A map that failed to load was asked for again every frame.** Offline (or on a failing
  network) that meant a failed request, and a console error, 60 times a second. A file
  that fails is now left alone for a minute, and the next smaller one better than the map
  in use is tried instead.

### Added — M3 Daily use

- **Links to any view, saved views and curated moments** (Views, or V).
  - The address bar follows what is on screen, about once a second: a reload comes back to
    it, and the link can be shared as it is. It holds the time (unless the clock follows
    the present), the rate and pause, the body, the camera mode and scale, the camera
    (`view=az,el,alt[,tilt]`, to a thousandth of its altitude from 1 m to 100 AU) or the
    sky view's look (`look=az,alt,fov`), and the layers changed from the defaults. Links
    read as written (`view=30,20,250000`, not `%2C`).
  - Links shared before keep working (`?t=…&focus=…&mode=…&scale=…`). A parameter that does
    not read is ignored with a note in the console, and the rest still apply; times without
    a zone are UTC; times and cameras out of range are brought into it.
  - The Views panel copies or shares a link with or without the time and the place, saves
    views on this device (named, opened again, deleted) and opens curated moments: the
    total solar eclipse of 8 April 2024 over North America, Hale–Bopp at perihelion seen
    from Greenwich, 3I/ATLAS passing Mars on 3 October 2025, and Jupiter and Saturn 6′
    apart from Rome on 21 December 2020. Every claim a moment makes (3 min 45 s of totality
    at Findlay, Ohio; 0.91 AU from the Sun; 29 million km from Mars; the closest pairing
    since 1623) is checked against EclipseWise's tables or the engine.
  - Your place stays yours: the address bar never holds it, and a link holds it only when
    the "the place" box is ticked, by default for a view of the sky from a city, never by
    default for the device's position or one typed in. A place that comes with a link or a
    moment is used for that view only (the clock says "for this view"; the place panel goes
    back to yours) and is never stored.
- **The sky from your place** (the Sky button, G or 4; `?mode=sky`). The view stands
  1.7 m above the ground at your place and looks at the sky as it is at the simulated
  moment.
  - From space it flies to above the place, then descends and turns from the ground to the
    sky over the last stretch; G climbs back to where it came from, in the same camera mode
    and scale. With reduced motion it goes straight there; Esc finishes a move at once.
  - Drag moves the sky with the pointer, and the horizon stays level, looking straight up
    included. The wheel, a pinch or + − set the field from 120° down to 0.5°; the arrow
    keys look around; Home turns back to where the view started.
  - It starts on the chosen body if it is up; otherwise towards the Sun by day and in
    twilight, and towards the south (north in the southern hemisphere) at night. Choosing a
    body (a click, search or the Today tab) turns to it.
  - The sky view is always true to scale. Orbits and belts are not drawn, and only bodies
    above the horizon and bright enough to see at the current field are labelled, fainter
    ones as you zoom in. The readout gives where the view points, its field, and the chosen
    body's altitude and azimuth; with no body chosen the panel shows the Today tab.
  - The eye stands on Earth as drawn (the IAU ellipsoid, turned by IAU 2006/2000B
    precession–nutation and the Earth rotation angle). Its horizon frame agrees with
    astronomy-engine's to 0.1″.
  - City lights fade as the view descends below 50 km: from orbit they are a city's glow
    averaged over kilometres, which from the ground would light the whole land.
  - Everything is shown where you would see it, not where it is: each body as it was when
    its light left it, tilted by the eye's motion (Earth's orbit and turning, up to 21″),
    and lifted by the air, half a degree at the horizon, where the setting Sun and Moon are
    drawn flattened by it (the Sun by 16 % as its lower edge touches the horizon). The
    stars are aberrated and refracted too. Refraction is the formula JPL Horizons uses and
    fades as the view climbs into thinner air. Altitudes and azimuths agree with Horizons'
    to under 1″ for the Moon and Sun in 2018–2019, and within the ephemeris's own error
    (about 20″ for Saturn, Uranus and Neptune) over 1900–2099; with astronomy-engine's to
    1″.
  - The 88 constellations' stick figures and names, the compass points on the horizon
    and, with Grid or Z, a grid of altitude and azimuth. The figures (from d3-celestial)
    join the stars as drawn, so they meet the stars wherever the stars appear, the air's
    lift included: measured within 0.3 px of where astronomy-engine sees Orion's
    shoulders, at 72″ a pixel. A constellation's name shows while its point is above the
    horizon and clear of other labels and the panels. C turns the figures off.
  - The toolbar offers the layers each view draws: orbits and belts in space, the
    constellations and the grid from the ground.
  - The night is exposed for the stars when the Moon is up: the Moon and the planets are
    metered apart from the sky, so a small Moon no longer sets the exposure. Zoom in until
    the Moon is some 40 px across and the exposure keys on it, showing its face.
  - Earth's sky has its colours: ozone, which absorbs orange light and turns the sky
    above a sunset blue (it was olive-grey), and the light the air scatters more than
    once, up to half of the sky's light near the horizon. Checked against an exact
    solution of every order of scattering: within 15 % (4.5 % on average) for the Sun
    20–90° up, where the sky had been up to 53 % too dark.
  - The night sky has its own light. The Moon lights the air: under a full Moon the sky
    is blue and bright around the Moon, and the night is exposed about ten times shorter
    than a moonless one, so only the brighter stars show. Its light follows the Moon's
    phase and dims in a lunar eclipse; it lights the ground, the clouds and the sea (the
    Moon's path on the water) too. Checked against Krisciunas & Schaefer's model of the
    moonlit sky: within 0.4 magnitude, 0.25 on average.
  - Airglow, the light the upper atmosphere gives off at night: a green layer at 85–100 km
    and a red one at 200–300 km, from their emission lines. From the ground it is the
    faint glow of a moonless sky, brighter towards the horizon (22.6 magnitudes per
    square arcsecond at the zenith, where a dark site's sky leaves about 22.5 for it);
    from orbit, a thin green band along the night side's limb.

- **Today, where you are** (the Today tab of the right-hand panel, or T). For the place
  and the simulated day:
  - the Sun's rise, set, highest point, daylight and three twilights, and the Moon's
    phase (drawn as seen from your hemisphere), rise and set;
  - each planet tonight: when it is at least 5° up while the Sun is 6° or more down
    ("From 23:36 until dawn"), where and how high it gets, its magnitude, its
    constellation, whether it needs binoculars, or why it cannot be seen (too close to
    the Sun, up only by day, below the horizon, no dark sky);
  - the next 30 days: the Moon's quarters, equinoxes and solstices (with what they mean
    in your hemisphere), Earth's perihelion and aphelion, oppositions, conjunctions with
    the Sun, greatest elongations, and close passes of the Moon and the bright planets
    (none in the Sun's glare);
  - the next solar and lunar eclipses, whether each is seen from the place, how much of
    the Sun is covered, and the next one that is, with the local maximum's time.
  - Each event is timed no more finely than it is known: to the minute, to the hour (≈)
    for planetary events and close passes, to the day for Earth's perihelion.
  - Clicking an event moves the clock to it and shows its body; clicking a planet flies
    to it. The report is built in a background worker, so the view never waits for it,
    and rebuilt when the place, the local day or the hour changes. The tab is remembered
    between visits.

- **Your place and time zone.** The clock's local time now follows a place, which starts as
  the largest city in the device's time zone (Paris for Europe/Paris; Greenwich for UTC)
  and can be set three ways from the pin under the clock (or P):
  - the device's position, rounded to about 1 km and named after the nearest city;
  - a search of 34,005 cities (GeoNames: every place of 15,000 people or more, and
    capitals), offline, by any of their names ("Wien", "Bombay"), accents optional,
    narrowed by country or US state ("springfield, mo");
  - latitude and longitude typed in degrees or degrees-minutes-seconds, or pasted as map
    sites copy them, with the nearest city's time zone unless another is chosen.
  - The place stays on the device. Daylight-saving rules come from the browser, including
    the days that begin at 01:00 where clocks change at midnight.

- **An almanac engine** (shown in the Today tab): rise, set, transit and twilight for any
  place; Moon phases, perigees and apogees; equinoxes, solstices and Earth's apsides;
  oppositions, conjunctions, greatest elongations and close approaches; solar eclipses
  with local circumstances, and lunar eclipses.
  - Checked against JPL DE440 to the second (phases 7.3 s, twilight 0.13 s), USNO's tables
    to about a minute (5,909 rises and sets within 0.96 min; 1,038 phases and 804 seasons
    within 0.65 and 1.04 min while ΔT is observed, 1.3 and 1.8 min by 2100 as the two ΔT
    forecasts part), and NASA's eclipse
    catalogues: all 452 solar eclipses of 1901–2100 with their type, and the path of the
    2024-04-08 eclipse (greatest eclipse 4.1 km from NASA's, width 200.6 km against 198).
  - The pipeline now computes these events from DE440 with Skyfield, as a reference to the
    second where the almanacs give the minute.
  - Where astronomy-engine departs from the almanacs, the engine corrects it: its Moon
    phases came 26–49 s late (geometric longitudes, without the Sun's aberration; now
    within 7.3 s of DE440), and it called eight non-central total and annular eclipses
    partial.

### Fixed — found building the sky view

- **A rising Moon put the night 445× too dark, and five stars showed in a 70° view.** From
  the ground the air makes the whole view one metered object, and the Moon's few blocks
  were its bright part. Bodies' disks are now metered apart from the sky (ADR-0010).
- **Lines and markers were metered as light where they crossed air or a planet.** Their
  mask value, −1024, was clamped to 0 by three.js on its way to the target, and their
  antialiased edges read as partly physical: as the exposure fell they read brighter, and
  zoomed on the Moon from the ground the constellation lines set the exposure. The value
  is now written after the clamp; a read-back test checks that no pixel a line touches is
  physical.
- **With reduced motion, the scale switch did nothing on screen:** the blend was skipped
  and the old scale stayed. It now switches at once.
- **The Moon's magnitude was a Lambert sphere's,** 1.4 magnitudes too bright at quarter, in
  the info panel and for its point of light. It now follows the Moon's phase law (Allen's,
  as Krisciunas & Schaefer use it), within 0.02 of astronomy-engine's.
- **A path of sunlight crossed dry land at grazing angles.** The water mask is a JPEG, and
  its ringing leaves a few per cent of "water" on land near coasts and rivers (2/255 at
  Paris), which the glint, bright at grazing angles, turned into a sun path. The mask now
  reads land below 4 %.
- **On WebGPU, planet and moon maps were blocky up close.** Each material starts on a
  one-pixel placeholder until its map loads, and on WebGPU the map kept the placeholder's
  sampling, which was nearest-texel: magnified, every map showed its texels as squares
  (Earth from 400 km), and none had its mipmaps blended or its anisotropic filtering. The
  placeholders now sample as the maps do; a test magnifies a checkerboard on both
  back-ends (the largest step between neighbouring pixels was 153 levels on WebGPU).

### Fixed — found building the almanac engine

- **A comet far from the Sun showed the brightness of a coma it does not have**: Halley at
  35 au read +25.6. An inactive comet now shows its bare nucleus, +29.5.

### Added — M2 Visual fidelity

- **Comets' comae and tails**, from each comet's orbit and its measured magnitude law.
  - The dust tail is grains released over the last 150 days, each moved along its own orbit
    under the Sun's gravity, weakened by radiation pressure (the Finson–Probstein model).
    It curves and lags in the orbital plane, as real dust tails do.
  - The ion tail lies along the solar wind as the comet meets it, a few degrees off the
    direction away from the Sun.
  - Their light is physical. The head's brightness is the comet's magnitude law, and the
    dust's follows from it. At the eye's exposure, Hale–Bopp at its 1997 perihelion shows
    a bright head and both tails; NEOWISE and Halley show a short, faint fan.
  - Checked against an independent integrator, within 7 mm. End-to-end tests on WebGL 2
    and WebGPU find the drawn light within 0.5 % of the model's in all, and within 0.51 %
    in every bright 20-pixel cell.
  - The brightness is an estimate, good to a factor of a few; ADR-0013 lists its
    assumptions. Tails do not yet brighten when seen with the Sun behind them.
- **The asteroid and Kuiper belts**: 150,000 minor planets from Lowell Observatory's
  astorb catalogue (the 2013-07-27 snapshot), each moved along its own orbit on the GPU.
  - The largest well-determined orbits are shipped in two tiers, 30,000 and 120,000. They
    are fetched the first time the view pulls back from a body. `B` or the toolbar's
    Belts button toggles them.
  - The resonances show: the Kirkwood gaps, the Hildas, and Jupiter's Trojans in their
    two swarms. Dots are tinted by orbit class. A crowded class dims as the view pulls
    back, so the main belt stays a belt at 100 au while the sparse Kuiper belt stays
    visible.
  - Checked against JPL: Ceres, Pallas, Juno and Vesta within 1.4° up to 13 years from the
    elements' epoch; Pluto's dot within 146″ up to 10 years. The Trojans keep to their
    swarms from 1900 to 2100.
  - The GPU computes in float32. A test simulates its arithmetic: within 17,000 km of the
    float64 result over 1900–2100, 2,000 km today. End-to-end tests on WebGL 2 and WebGPU
    find every isolated dot within 0.05 px of its predicted position.
  - The shader computes its own sines and cosines. The software renderer's are off by
    2 × 10⁻⁴, which would put dots up to 2 px out.
- **Eclipse shadows**, umbra and penumbra, from every body onto every other: the Moon's on
  Earth and Earth's on the Moon, the Galilean moons' on Jupiter and Jupiter's on them,
  Titan's on Saturn.
  - The light left is the part of the limb-darkened Sun the occulter leaves in view,
    oblate planets included. It is read from a table built from the exact formula, and
    agrees with it to 0.05 %.
  - Shadows fall where they really do. Light time is included: it moves the Moon's shadow
    on Earth by 38 km. Readable scale does not move them.
  - The air and the clouds are shadowed too. A moon drawn as a point dims in its planet's
    shadow.
  - Checked against NASA's eclipse catalogues for 1901–2100. The shadow's axis lands within
    11 km of NASA's point of greatest eclipse for 264 central solar eclipses, 2024-04-08
    included. Each is total, annular or hybrid as catalogued. The Moon goes dark in every
    total lunar eclipse.
  - End-to-end tests photograph Io's and Europa's shadows on Jupiter. Every pixel matches
    the exact model to within 1 of 255 levels, on WebGL 2 and WebGPU.
- **The Sun's glare.**
  - The light a camera scatters around an overexposed Sun: a soft halo whose size follows
    how overexposed it is. It reaches a few hundred pixels in deep space and about a
    hundred beside a sunlit planet.
  - Seen from far away, the Sun swells smoothly from a star into a glare.
  - It fades as a planet or moon covers the Sun, by the part of the limb-darkened disk
    still in view; oblate planets are exact.
  - It dims and reddens through the air it crosses: a half-set Sun at Earth's limb from
    orbit, an orange midnight Sun from the ground.
  - The glare never changes the exposure.
  - End-to-end tests photograph it and compare it with the model on WebGL 2 and WebGPU:
    energy exact, brightness within 0.03 %, centred within 0.002 px, colour within 0.01 %.
- **Physical light and automatic exposure.**
  - Planets are lit by the sunlight at their own distance: Neptune gets 1/900 of Earth's.
  - The Sun's disk shines at its real brightness, about 46,000 times a sunlit white
    surface, with limb darkening.
  - The scene is rendered in HDR and exposed automatically, the way a camera would.
    Neptune reads as bright on screen as Earth, and the Sun up close as a white-hot disk.
  - The exposure keys on the main object in view and ignores the scatter of small disks in
    the overview. It adapts in about a second: faster towards light than towards dark.
- **Stars behave as in photographs.**
  - Hidden beside a sunlit planet and in the daytime sky.
  - At dusk, only the brightest show.
  - At night and in deep space, the full sky.
  - Their brightness follows the exposure linearly, from a night-sky look that compresses
    their range for the eye.
- Dithered output, so dark gradients (night sides, twilight skies) no longer band.
- **Planet maps at their real albedo.** Each texture's mean brightness is scaled so the
  disk reflects as much light as the body's catalogue geometric albedo says. That is the
  same model the magnitudes use, so a planet no longer jumps in brightness when its point
  becomes a disk. Neptune's map was 5 times too dark, the Moon's 1.7 times too bright. A
  test sums each disk's light in the frame and compares it with the body's magnitude,
  close-range geometry included: they agree to 0.6 %. A real map still shows its own
  structure: a hemisphere in view can be up to 40 % brighter or darker than the map's mean
  (ADR-0010).

- **Earth's atmosphere**: single scattering by molecules and aerosols over the oblate
  Earth, from catalogue optical depths (Hansen & Travis 1974; a clean continental aerosol
  from OPAC). The blue limb from space, haze towards the horizon, a reddened terminator, a
  sky from 1 m to orbit, and sunlight on the ground dimmed and reddened by the air it
  crossed. An end-to-end test compares rendered sky pixels with the float64 model: within
  1 of 255 levels over 64,000 pixels on WebGL 2, and the same on WebGPU for the limb view.
  Readable scale magnifies the air with the planet without changing its colours.
- **Clouds** as one deck at 5 km inside the atmosphere: lit through the air above them,
  seen through the air below them from the ground, casting shadows on the surface.
- **Sun glint** on the oceans: a Cook–Torrance microfacet sea with Cox–Munk slope
  statistics; the glint lands where the geometry puts it.
- **City lights** on the night side, fading in from sunset until the Sun is 9° down.
- **Saturn's rings**, ray-traced as a flat annulus in Saturn's equatorial plane, with exact
  depth, so they cross in front of the planet and pass behind it correctly at any distance
  (checked from 1 m above the B ring out to 8 AU). Lit face by single-scattering
  reflection, unlit face by diffuse transmission (from below, the thin C ring glows and the
  dense B ring is dark), translucent face-on and opaque edge-on, with a backscattering
  particle phase function.
- **Shadows both ways**: Saturn's shadow on the rings, with the penumbra, from a ray to the
  Sun against the oblate planet; the rings' banded shadow on Saturn, dimmed by each ring's
  optical depth. An end-to-end test finds the shadow's edges in the rendered frame within
  0.2 px of their float64 prediction, on WebGL 2 and WebGPU.
- The ring texture's radial scale is fitted to published ring edges (B ring outer edge,
  Encke gap, Keeler gap, A ring outer edge; residuals ≤ 17 km) instead of assumed.

### Changed

- Night sides are darker: the faint light standing in for starlight and airglow is now at
  its real level, 10 times lower. Neptune's night side read as lit.
- The sky-model comparison test now holds the exposure at 1, turns the dither off and
  includes the sunlight at Earth's distance (it was implicitly 1 au).
- `render/alphaFill.ts` is removed; the HDR output pass writes the canvas's alpha.

- The precision tests read the horizon against a bright sky (the sky colour is measured
  rather than assumed black) and check their own resolution each run by tilting the camera
  0.64 px. That check showed the resolution is about a third of a pixel (4× MSAA
  antialiases a level edge in quarter steps), so the README's "0.001 px" overstated what
  was measured; it now says what the test resolves.
- Readable scale keeps Saturn's moons outside its magnified rings, not only its disk.
- The ring colour strip is cleaned: the source stores pure blue under transparent texels
  and saturated violet in thin regions, which showed as coloured bands near edge-on.

### Fixed — found publishing the demo

- When Orrery could not start, the page stayed blank. A start-up screen now covers the page
  until the interface is up and says what went wrong instead: a script that did not
  download or that failed, an error that unmounted the interface, or a start taking longer
  than 20 seconds. It shows the build, whether WebGPU and WebGL 2 are present, and the
  browser, with Reload and Try WebGL 2.
- A GitHub Pages site set to publish the branch serves the source files, which cannot run,
  and showed a blank page. It now says so, and names the setting to change.

### Fixed — found in the hero-view review

- In readable scale, Halley's nucleus was magnified until it was wider than its own coma,
  which it hid (from 0.4 AU in March 1986). While a comet is active its nucleus now stays
  within a twentieth of its head's radius.
- Focusing a bright comet put the camera inside its head, and the view was white
  (Hale–Bopp in 1997, framed from 2 million km inside a head of 3 million). An active
  comet is now framed side-on to the Sun, from 30 times its head's radius: its head and
  the near part of its tails across the view.
- A far body's label could sit among a near system's moons: Halley's Comet, some 30 AU
  away, was labelled between Io's and Europa's orbits in the view of Jupiter's system. A
  body far behind the focused system is no longer labelled where it falls within the
  system on screen.
- Flying to a body from far away stopped far short of it: from Saturn, the flight to Earth
  ended 31 million km out, with Earth a few pixels across; Ceres, Phobos, Pluto and
  Halley's nucleus likewise. Readable scale magnifies distant bodies, and the flight was
  aimed by the size the body had from where it began, not the true size it has on arrival.
  Every flight now ends with the body at its true size, across 40 % of the view. With
  reduced motion the camera jumps instead, and it landed 1 m above Saturn's clouds; it
  now lands framed as well.
- A label sat over the edge of a large disk (the Sun's, Saturn's): it now clears the limb.
- The clock and the readouts were hard to read over a bright scene (a daytime sky, a planet
  filling the view). Soft dark gradients behind them, invisible against space, keep them
  readable, and every label has a tighter dark edge. The dimmest text is a little brighter:
  against black it now meets the WCAG contrast minimum for small text.

### Fixed — found while building the glare

- A distant planet's exposure was set by the planets magnified beside it in readable
  scale: Neptune's view was exposed for Jupiter and Saturn drawn many times their size.
  The meter now counts a magnified body at its real share of the light.
- The antialiased edges of orbit lines leaked into the exposure meter.

### Fixed — found while building Earth

- A dark dashed line along antialiased limbs on WebGL 2: the canvas is always
  transparent there, and edge pixels with alpha below 1 were darkened by the page.

### Added — M1 Foundation

- **Simulation core**: time scales (UTC, TAI, TT, TDB, UT1 via ΔT) on two-part Julian
  dates; IAU 2006/2000B precession–nutation, sidereal time, topocentric frames, aberration
  and light deflection; IAU rotation models. Checked against ERFA.
- **Ephemerides** behind one interface: astronomy-engine for the Sun, planets, Moon, Pluto
  and the Galilean moons; ports of TASS 1.7, GUST86 and the Martian-satellite theory
  (equal to the original C to 1 mm); synchronous Charon and Triton; a universal-variable
  Kepler propagator for asteroids, comets and interstellar objects. Accuracy tests against
  DE440 and Horizons, with every tolerance justified.
- **Catalogue** of 47 bodies and 7 barycentres, every physical value with its source.
- **Renderer**: WebGPU with WebGL 2 fallback; float64 floating origin; ray-traced exact
  ellipsoids; reversed-Z depth with a logarithmic fallback. No jitter from 1 m above a
  surface to 100 AU out (measured in CI). Recovers from GPU device or context loss.
- **Explorer**: orbit, track and lock cameras; flights between bodies; true and readable
  scale with an animated transition; orbit paths (smooth through perihelion, hairpins for
  near-parabolic comets); labels and picking; stars to magnitude 8 with proper motion.
- **UI**: search (Ctrl/⌘ K), info panel with sources, time bar (rates up to 10 years per
  second, reverse, jump to a date), HUD, keyboard shortcuts and help with data credits.
- **Tooling**: data pipeline (Python, uv) with reproducible outputs and a provenance log;
  `scripts/fetch-assets`; Playwright tests for precision, placement, controls and device
  loss on WebGL 2 and WebGPU; GitHub Actions CI with a Pages deploy.

### Fixed — found while building M1

- Star right ascensions: HYG v4.1 moved Hipparcos positions to J2000 without the 1/cos δ
  factor, leaving stars up to 15″ from their J2000 places (Polaris 30″ in α). Corrected in
  the pipeline.
- Clicking a label did nothing (the viewport captured the pointer first).
- The info panel covered the second row of a wrapped toolbar; the time bar covered the
  HUD on medium-width windows, and its date and rate wrapped on phones.
- The HUD's "Scale" row read as contradicting the scale switch; it is now "Size".
- Orbit paths: polygonal perihelion arcs (Hale–Bopp), a jagged near-parabolic arc for
  NEOWISE, and spoke-like lines from near-radial orbits in the overview.
